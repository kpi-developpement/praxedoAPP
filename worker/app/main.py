"""Worker FastAPI : exécute les flows avec Playwright et scanne les pages."""
from __future__ import annotations

import asyncio
import base64
import secrets
import hmac
import time
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from .browser import BrowserManager, BrowserUnavailable
from .config import config
from .driver import PlaywrightDriver, StepError
from .engine import Engine, RunContext
from .events import HttpEmitter
from .htmlsel import convert, looks_like_html
from .recorder import RecorderSession
from .models import FlowDef, HtmlSelectorRequest, RecorderRequest, RunRequest, ScanRequest, SelectorTestRequest, ValidateRequest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("praxedo.worker")

browsers = BrowserManager()
class RunHandle:
    """Un run en cours : arrêt, pause et vue en direct (image de la page diffusée aux spectateurs)."""

    def __init__(self, live_key: str | None):
        self.task: asyncio.Task | None = None
        self.stop = asyncio.Event()
        self.resume = asyncio.Event()
        self.resume.set()
        self.live_key = live_key
        self.viewers: set[WebSocket] = set()
        self.last_frame: dict | None = None
        self.lock = asyncio.Lock()

    async def broadcast(self, message: dict):
        if message.get("type") == "frame":
            self.last_frame = message
        async with self.lock:
            for ws in list(self.viewers):
                try:
                    await ws.send_json(message)
                except Exception:  # noqa: BLE001 - spectateur parti
                    self.viewers.discard(ws)


runs: dict[int, RunHandle] = {}
recorders: dict[str, RecorderSession] = {}
MAX_RECORDERS = 2
run_slots = asyncio.Semaphore(config.max_concurrent_runs)


def _clean_leftover_media():
    """Vidéos restées sur le worker après un arrêt brutal : elles n'ont pas pu partir, on les supprime."""
    import shutil
    import time

    if not config.media_dir.is_dir():
        return
    for item in config.media_dir.iterdir():
        try:
            if time.time() - item.stat().st_mtime > 3600:
                shutil.rmtree(item, ignore_errors=True) if item.is_dir() else item.unlink(missing_ok=True)
        except OSError:
            pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    _clean_leftover_media()
    yield
    for handle in list(runs.values()):
        handle.stop.set()
        if handle.task:
            handle.task.cancel()
    for rec in list(recorders.values()):
        await rec.close(None)
    await browsers.close()


app = FastAPI(title="praxedo worker", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["*"])

DEMO_DIR = Path(__file__).parent / "demo"
app.mount("/demo", StaticFiles(directory=DEMO_DIR, html=True), name="demo")


def require_token(x_worker_token: str | None = Header(default=None)):
    if not hmac.compare_digest(x_worker_token or "", config.worker_token):
        raise HTTPException(status_code=403, detail="Token worker invalide")


@app.get("/health")
async def health():
    return {"status": "ok", "activeRuns": len(runs), "headless": config.headless}


@app.post("/validate", dependencies=[Depends(require_token)])
async def validate(req: ValidateRequest):
    try:
        flow = FlowDef.model_validate(req.flow)
    except ValidationError as exc:
        errors = [
            {"path": ".".join(str(p) for p in e["loc"]), "message": e["msg"]}
            for e in exc.errors()
        ]
        return {"ok": False, "errors": errors}
    return {"ok": True, "errors": [], "steps": len(flow.steps), "rules": len(flow.errorRules)}


async def _upload_media(url: str | None, path: str | None):
    """Envoie une vidéo au backend (qui la garde dans son volume Docker) puis la supprime du worker."""
    if not path:
        return
    file = Path(path)
    try:
        if url and file.exists() and file.stat().st_size > 0:
            import httpx

            async with httpx.AsyncClient(timeout=120) as client:
                res = await client.post(url, content=file.read_bytes(),
                                        headers={"X-Worker-Token": config.worker_token, "Content-Type": "video/webm"})
                if res.status_code >= 400:
                    log.warning("Envoi de la vidéo refusé (%s): %s", res.status_code, res.text[:200])
    except Exception as exc:  # noqa: BLE001 - la vidéo est un bonus
        log.warning("Envoi de la vidéo impossible: %s", exc)
    finally:
        try:
            file.unlink(missing_ok=True)
            if file.parent != config.media_dir and not any(file.parent.iterdir()):
                file.parent.rmdir()
        except OSError:
            pass


async def _start_live(page, handle: RunHandle):
    """Diffuse l'image de la page du run (screencast Chromium) aux spectateurs de la vue en direct."""
    try:
        cdp = await page.context.new_cdp_session(page)

        async def on_frame(params):
            await handle.broadcast({"type": "frame", "data": params["data"]})
            try:
                await cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
            except Exception:  # noqa: BLE001 - page fermée
                pass

        cdp.on("Page.screencastFrame", lambda params: asyncio.create_task(on_frame(params)))
        await cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 55, "maxWidth": 1366, "maxHeight": 900})
    except Exception as exc:  # noqa: BLE001 - la vue en direct est un bonus, le run continue
        log.warning("Vue en direct indisponible: %s", exc)


async def _download_files(req: RunRequest, emit) -> Path:
    """Prépare la liste des fichiers choisis au lancement (une ligne par fichier : nom, dossier, chemin).
    Chaque fichier n'est téléchargé depuis le backend qu'au moment de son tour, puis effacé : même avec
    40 gros fichiers, un seul est sur le disque du worker à la fois."""
    folder = config.media_dir / f"files-run-{req.runId}"
    folder.mkdir(parents=True, exist_ok=True)
    rows = []
    for i, f in enumerate(req.files):
        safe = "".join(c if c.isalnum() or c in "._- " else "_" for c in f.name)[:150] or f"fichier-{i}"
        target = folder / f"{i:04d}" / safe
        rows.append({"id": f.id, "nom": f.name, "dossier": f.folder, "sha256": f.sha256,
                     "chemin": str(target.resolve()), "_url": f.url})
    req.flow.variables[req.filesVariable] = rows
    await emit({"type": "log", "level": "info", "message": f"{len(rows)} fichier(s) choisis pour ce run"})
    return folder


async def fetch_item_file(item: dict, emit) -> None:
    """Télécharge (en flux, sans tout charger en mémoire) le fichier d'un tour depuis le backend."""
    import hashlib

    import httpx

    url, target = item.get("_url"), Path(item["chemin"])
    if not url or target.exists():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_suffix(target.suffix + ".part")
    sha = hashlib.sha256()
    started = time.monotonic()
    size = 0
    async with httpx.AsyncClient(timeout=httpx.Timeout(600, connect=30)) as client:
        async with client.stream("GET", url, headers={"X-Worker-Token": config.worker_token}) as res:
            if res.status_code != 200:
                raise RuntimeError(f"fichier non reçu du serveur ({res.status_code})")
            with part.open("wb") as out:
                async for chunk in res.aiter_bytes(1 << 20):
                    out.write(chunk)
                    sha.update(chunk)
                    size += len(chunk)
    if item.get("sha256") and item["sha256"] != "x" and sha.hexdigest() != item["sha256"]:
        part.unlink(missing_ok=True)
        raise RuntimeError("fichier abîmé pendant la copie depuis le serveur (empreinte différente)")
    part.replace(target)
    await emit({"type": "log", "level": "info",
                "message": f"« {item.get('nom')} » prêt ({size / 1048576:.1f} Mo en {time.monotonic() - started:.1f} s)"})


def drop_item_file(item: dict) -> None:
    if item.get("_url"):
        Path(item["chemin"]).unlink(missing_ok=True)


async def _execute(req: RunRequest, handle: RunHandle):
    http_emit = HttpEmitter(req.callbackUrl, config.worker_token)

    async def emit(event: dict):
        if event.get("type") in {"progress", "log", "status"}:
            live = {k: v for k, v in event.items() if k != "screenshot"}
            await handle.broadcast({**live, "type": "event", "event": event["type"]})
        await http_emit(event)

    try:
        async with run_slots:
            if handle.stop.is_set():
                await emit({"type": "status", "status": "stopped", "error": "Arrêté avant le démarrage"})
                return
            settings = req.flow.settings
            video = None
            files_dir = await _download_files(req, emit) if req.files else None
            video_dir = str(config.media_dir / f"run-{req.runId}") if settings.recordVideo else None
            try:
                async with browsers.page(req.sessionKey, use_session=settings.reuseSession,
                                         width=settings.viewportWidth, height=settings.viewportHeight,
                                         video_dir=video_dir,
                                         insecure_hosts=settings.allowInvalidCertHosts) as page:
                    video = page.video
                    await _start_live(page, handle)
                    ctx = RunContext(run_id=req.runId, flow=req.flow, driver=PlaywrightDriver(page),
                                     emit=emit, stop_event=handle.stop, resume_event=handle.resume,
                                     fetch_item=lambda item: fetch_item_file(item, emit), drop_item=drop_item_file)
                    await Engine(ctx).run()
            except Exception as exc:  # noqa: BLE001 - ex: navigateur impossible à lancer
                log.exception("Run %s: erreur", req.runId)
                await emit({"type": "log", "level": "error", "message": f"Navigateur indisponible : {exc}"})
                await emit({"type": "status", "status": "failed", "error": f"Navigateur indisponible : {exc}"})
            if video is not None:
                # La vidéo n'est complète qu'une fois la page fermée (fin du bloc ci-dessus).
                try:
                    path = await video.path()
                except Exception:  # noqa: BLE001
                    path = None
                upload = req.callbackUrl.rsplit("/events", 1)[0] + "/video" if req.callbackUrl else None
                await _upload_media(upload, path)
            if files_dir:
                import shutil

                shutil.rmtree(files_dir, ignore_errors=True)  # les copies des fichiers ne restent pas sur le worker
    finally:
        runs.pop(req.runId, None)
        await handle.broadcast({"type": "end"})
        for ws in list(handle.viewers):
            try:
                await ws.close()
            except Exception:  # noqa: BLE001
                pass
        await http_emit.close()


@app.post("/runs", status_code=202, dependencies=[Depends(require_token)])
async def start_run(req: RunRequest):
    if req.runId in runs:
        raise HTTPException(status_code=409, detail="Run déjà en cours")
    handle = RunHandle(req.liveKey)
    runs[req.runId] = handle
    handle.task = asyncio.create_task(_execute(req, handle))
    return {"accepted": True, "runId": req.runId}


def _handle(run_id: int) -> RunHandle:
    handle = runs.get(run_id)
    if handle is None:
        raise HTTPException(status_code=404, detail="Run inconnu")
    return handle


@app.post("/runs/{run_id}/stop", dependencies=[Depends(require_token)])
async def stop_run(run_id: int):
    handle = _handle(run_id)
    handle.stop.set()
    handle.resume.set()
    return {"stopping": True}


@app.post("/runs/{run_id}/pause", dependencies=[Depends(require_token)])
async def pause_run(run_id: int):
    _handle(run_id).resume.clear()
    return {"paused": True}


@app.post("/runs/{run_id}/resume", dependencies=[Depends(require_token)])
async def resume_run(run_id: int):
    _handle(run_id).resume.set()
    return {"paused": False}


@app.websocket("/runs/{run_id}/live")
async def run_live(ws: WebSocket, run_id: int, key: str = ""):
    """Vue en direct d'un run : images de la page + avancement des steps."""
    handle = runs.get(run_id)
    if handle is None or not handle.live_key or not hmac.compare_digest(key, handle.live_key):
        await ws.close(code=4403)
        return
    await ws.accept()
    handle.viewers.add(ws)
    if handle.last_frame:
        await ws.send_json(handle.last_frame)
    await ws.send_json({"type": "event", "event": "progress", "state": "paused" if not handle.resume.is_set() else "live"})
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        handle.viewers.discard(ws)


async def _open(page, url: str, wait_ms: int, wait_for: str | None = None):
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
        try:
            await page.wait_for_load_state("networkidle", timeout=5_000)
        except Exception:  # noqa: BLE001 - certaines pages ne sont jamais "idle"
            pass
        if wait_for:
            await page.locator(wait_for).first.wait_for(timeout=15_000)
        if wait_ms:
            await asyncio.sleep(wait_ms / 1000)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=f"Impossible d'ouvrir la page : {str(exc).splitlines()[0]}")


@app.exception_handler(BrowserUnavailable)
async def browser_unavailable(_, exc: BrowserUnavailable):
    from fastapi.responses import JSONResponse

    return JSONResponse(status_code=503, content={"detail": f"Navigateur indisponible : {exc}"})


@app.post("/scan", dependencies=[Depends(require_token)])
async def scan(req: ScanRequest):
    """Ouvre l'URL (avec la session du flow si elle existe) et liste tableaux, champs et boutons."""
    async with browsers.page(req.sessionKey, use_session=True, save_session=False) as page:
        await _open(page, req.url, req.waitMs, req.waitForSelector)
        driver = PlaywrightDriver(page)
        result = await driver.scan()
        if req.screenshot:
            shot = await driver.screenshot()
            result["screenshot"] = base64.b64encode(shot).decode("ascii") if shot else None
        return result


DESCRIBE_JS = """(els) => els.slice(0, 5).map((el) => {
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const attrs = ["type", "name", "id"].filter((a) => el.getAttribute(a)).map((a) => ` ${a}="${el.getAttribute(a)}"`).join("");
  const label = clean(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "");
  const visible = !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  return `<${el.tagName.toLowerCase()}${attrs}>` + (label ? ` « ${label.slice(0, 60)} »` : "") + (visible ? "" : " (caché)");
})"""


@app.post("/selector/from-html", dependencies=[Depends(require_token)])
async def selector_from_html(req: HtmlSelectorRequest):
    """Convertit un élément HTML collé depuis l'inspecteur en sélecteur (sans ouvrir de page)."""
    return convert(req.html).__dict__


def _explain(count: int, selector: str, found: list[str]) -> str:
    if count == 0:
        return f"Aucun élément trouvé pour {selector} sur cette page."
    if count == 1:
        return f"1 élément trouvé : {found[0] if found else selector}. Le step visera cet élément."
    return (f"{count} éléments trouvés pour {selector} : le step visera le premier ({found[0] if found else '?'}). "
            "Rendez le sélecteur plus précis si ce n'est pas le bon.")


@app.post("/scan/selector", dependencies=[Depends(require_token)])
async def test_selector(req: SelectorTestRequest):
    """Teste un sélecteur (ou un HTML collé) sur une page : éléments trouvés, expliqués en français."""
    async with browsers.page(req.sessionKey, use_session=True, save_session=False) as page:
        await _open(page, req.url, req.waitMs)

        async def probe(selector: str) -> tuple[int, list[str]]:
            loc = page.locator(selector)
            count = await loc.count()
            found = await loc.evaluate_all(DESCRIBE_JS) if count else []
            return count, found

        try:
            if not looks_like_html(req.selector):
                count, found = await probe(req.selector)
                return {"selector": req.selector, "converted": False, "count": count, "samples": found,
                        "explanation": _explain(count, req.selector, found), "candidates": []}

            conv = convert(req.selector)
            cands = conv.candidates or (conv.options[0]["candidates"] if conv.options else [])
            results = []
            for cand in cands:
                count, found = await probe(cand["selector"])
                results.append({**cand, "count": count, "samples": found})
            best = next((c for c in results if c["count"] == 1), None) or \
                next((c for c in results if c["count"] > 1), None) or (results[0] if results else None)
            if best is None:
                return {"selector": None, "converted": True, "count": 0, "samples": [], "candidates": [],
                        "explanation": conv.message}
            explanation = f"HTML collé converti en {best['selector']} ({best['reason']}). " + \
                _explain(best["count"], best["selector"], best["samples"])
            return {"selector": best["selector"], "converted": True, "count": best["count"],
                    "samples": best["samples"], "explanation": explanation, "candidates": results}
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 - sélecteur invalide
            raise HTTPException(status_code=422, detail=f"Sélecteur invalide : {str(exc).splitlines()[0]}")


# ---------------------------------------------------------------- enregistreur en direct

def _state_path(rec: RecorderSession) -> str | None:
    path = browsers.session_path(rec.session_key)
    return str(path) if path else None


async def _close_recorder(rec_id: str):
    rec = recorders.pop(rec_id, None)
    if rec is None:
        return
    path = browsers.session_path(rec.session_key)
    if path:
        path.parent.mkdir(parents=True, exist_ok=True)
    video = await rec.close(str(path) if path else None)
    flow_id = rec.recorder.linked_flow if rec.recorder else None
    upload = f"{rec.backend_url.rstrip('/')}/api/internal/flows/{int(flow_id)}/recording" \
        if (flow_id and rec.backend_url) else None
    await _upload_media(upload, video)


async def _close_if_unused(rec_id: str, delay: float = 120):
    await asyncio.sleep(delay)
    rec = recorders.get(rec_id)
    if rec is not None and rec.ws is None:
        await _close_recorder(rec_id)


@app.post("/recorder/sessions", dependencies=[Depends(require_token)])
async def start_recorder(req: RecorderRequest):
    """Ouvre une page dans Chromium pour l'enregistreur. L'app s'y connecte ensuite en WebSocket avec la clé."""
    if len(recorders) >= MAX_RECORDERS:
        oldest = min(recorders.values(), key=lambda r: r.created)
        await _close_recorder(oldest.id)
    rec = RecorderSession(req.sessionKey, video_dir=str(config.media_dir / f"rec-{secrets.token_hex(4)}"))
    rec.backend_url = req.backendUrl
    rec.replay = req.replay
    rec.insecure_hosts = req.insecureHosts
    browser = await browsers.browser()
    state = browsers.session_path(req.sessionKey)
    # Avec des steps à rejouer, c'est le flow qui ouvre sa page de départ (comme un vrai run).
    await rec.start(browser, "about:blank" if req.replay else req.url, str(state) if state and state.exists() else None)
    recorders[rec.id] = rec
    asyncio.create_task(_close_if_unused(rec.id))
    return {"id": rec.id, "key": rec.key}


@app.delete("/recorder/sessions/{rec_id}", dependencies=[Depends(require_token)])
async def stop_recorder(rec_id: str):
    await _close_recorder(rec_id)
    return {"closed": True}


@app.websocket("/recorder/ws/{rec_id}")
async def recorder_ws(ws: WebSocket, rec_id: str, key: str = ""):
    rec = recorders.get(rec_id)
    if rec is None or not hmac.compare_digest(key, rec.key):
        await ws.close(code=4403)
        return
    await ws.accept()
    rec.ws = ws
    await rec.send({"type": "ready", "url": rec.page.url, **rec.viewport})
    shot = await rec.screenshot()
    if shot:
        await rec.send({"type": "frame", "data": shot, **rec.viewport})

    # Les actions sont faites dans l'ordre, une par une. La réponse à une boîte de dialogue (alert, confirm)
    # passe devant : sinon le clic qui a ouvert la boîte attendrait pour toujours.
    queue: asyncio.Queue = asyncio.Queue()

    async def consume():
        while True:
            item = await queue.get()
            try:
                await rec.recorder.handle(item)
            except Exception as exc:  # noqa: BLE001 - on garde la session ouverte
                await rec.send({"type": "error", "message": str(exc).splitlines()[0][:300]})

    prep = asyncio.create_task(rec.prepare()) if rec.replay is not None else None

    async def consume_after_prep():
        if prep is not None:
            await asyncio.gather(prep, return_exceptions=True)
        await consume()

    consumer = asyncio.create_task(consume_after_prep())
    try:
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == "dialog":
                await rec.answer_dialog(bool(msg.get("accept")), msg.get("text"))
            elif msg.get("type") == "move" and not queue.empty():
                continue  # la souris a déjà bougé plus loin : inutile de rejouer chaque position
            else:
                await queue.put(msg)
    except WebSocketDisconnect:
        pass
    finally:
        consumer.cancel()
        if prep is not None:
            prep.cancel()
        rec.ws = None
        await _close_recorder(rec_id)


__all__ = ["app", "StepError"]
