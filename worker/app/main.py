"""Worker FastAPI : exécute les flows avec Playwright et scanne les pages."""
from __future__ import annotations

import asyncio
import base64
import hmac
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
runs: dict[int, tuple[asyncio.Task, asyncio.Event]] = {}
recorders: dict[str, RecorderSession] = {}
MAX_RECORDERS = 2
run_slots = asyncio.Semaphore(config.max_concurrent_runs)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    for task, stop in list(runs.values()):
        stop.set()
        task.cancel()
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


async def _execute(req: RunRequest, stop: asyncio.Event):
    emit = HttpEmitter(req.callbackUrl, config.worker_token)
    try:
        async with run_slots:
            if stop.is_set():
                await emit({"type": "status", "status": "stopped", "error": "Arrêté avant le démarrage"})
                return
            settings = req.flow.settings
            try:
                async with browsers.page(req.sessionKey, use_session=settings.reuseSession,
                                         width=settings.viewportWidth, height=settings.viewportHeight) as page:
                    ctx = RunContext(run_id=req.runId, flow=req.flow, driver=PlaywrightDriver(page),
                                     emit=emit, stop_event=stop)
                    await Engine(ctx).run()
            except Exception as exc:  # noqa: BLE001 - ex: navigateur impossible à lancer
                log.exception("Run %s: erreur", req.runId)
                await emit({"type": "log", "level": "error", "message": f"Navigateur indisponible : {exc}"})
                await emit({"type": "status", "status": "failed", "error": f"Navigateur indisponible : {exc}"})
    finally:
        runs.pop(req.runId, None)
        await emit.close()


@app.post("/runs", status_code=202, dependencies=[Depends(require_token)])
async def start_run(req: RunRequest):
    if req.runId in runs:
        raise HTTPException(status_code=409, detail="Run déjà en cours")
    stop = asyncio.Event()
    task = asyncio.create_task(_execute(req, stop))
    runs[req.runId] = (task, stop)
    return {"accepted": True, "runId": req.runId}


@app.post("/runs/{run_id}/stop", dependencies=[Depends(require_token)])
async def stop_run(run_id: int):
    entry = runs.get(run_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="Run inconnu")
    entry[1].set()
    return {"stopping": True}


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
    await rec.close(str(path) if path else None)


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
    rec = RecorderSession(req.sessionKey)
    browser = await browsers.browser()
    state = browsers.session_path(req.sessionKey)
    await rec.start(browser, req.url, str(state) if state and state.exists() else None)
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
    await rec.send({"type": "ready", "url": rec.page.url, "width": 1280, "height": 800})
    shot = await rec.screenshot()
    if shot:
        await rec.send({"type": "frame", "data": shot, "width": 1280, "height": 800})
    try:
        while True:
            msg = await ws.receive_json()
            try:
                await rec.recorder.handle(msg)
            except Exception as exc:  # noqa: BLE001 - on garde la session ouverte
                await rec.send({"type": "error", "message": str(exc).splitlines()[0][:300]})
    except WebSocketDisconnect:
        pass
    finally:
        rec.ws = None
        await _close_recorder(rec_id)


__all__ = ["app", "StepError"]
