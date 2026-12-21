"""Worker FastAPI : exécute les flows avec Playwright et scanne les pages."""
from __future__ import annotations

import asyncio
import base64
import hmac
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from .browser import BrowserManager, BrowserUnavailable
from .config import config
from .driver import PlaywrightDriver, StepError
from .engine import Engine, RunContext
from .events import HttpEmitter
from .models import FlowDef, RunRequest, ScanRequest, SelectorTestRequest, ValidateRequest

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("praxedo.worker")

browsers = BrowserManager()
runs: dict[int, tuple[asyncio.Task, asyncio.Event]] = {}
run_slots = asyncio.Semaphore(config.max_concurrent_runs)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    for task, stop in list(runs.values()):
        stop.set()
        task.cancel()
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


@app.post("/scan/selector", dependencies=[Depends(require_token)])
async def test_selector(req: SelectorTestRequest):
    """Teste un sélecteur sur une page : nombre d'éléments trouvés et aperçu du texte."""
    async with browsers.page(req.sessionKey, use_session=True, save_session=False) as page:
        await _open(page, req.url, req.waitMs)
        loc = page.locator(req.selector)
        try:
            count = await loc.count()
            texts = [t.strip()[:120] for t in (await loc.all_inner_texts())[:5]]
        except Exception as exc:  # noqa: BLE001 - sélecteur invalide
            raise HTTPException(status_code=422, detail=f"Sélecteur invalide : {str(exc).splitlines()[0]}")
        return {"selector": req.selector, "count": count, "samples": texts}


__all__ = ["app", "StepError"]
