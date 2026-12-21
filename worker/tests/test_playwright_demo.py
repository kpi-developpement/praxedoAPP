"""Test de bout en bout avec un vrai Chromium sur le site de démo.
Ignoré si Chromium n'est pas installé (lancer `playwright install chromium`)."""
import asyncio
import threading
import time

import pytest
import uvicorn

from app.engine import Engine, RunContext
from app.models import FlowDef

playwright = pytest.importorskip("playwright.async_api")


def _chromium_available() -> bool:
    async def check():
        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            await browser.close()

    try:
        asyncio.run(check())
        return True
    except Exception:  # noqa: BLE001
        return False


pytestmark = pytest.mark.skipif(not _chromium_available(), reason="Chromium Playwright non installé")


@pytest.fixture(scope="module")
def server():
    from app.main import app

    config = uvicorn.Config(app, host="127.0.0.1", port=8765, log_level="warning")
    srv = uvicorn.Server(config)
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    time.sleep(1.5)
    yield "http://127.0.0.1:8765/demo"
    srv.should_exit = True


def test_demo_flow_end_to_end(server):
    import json
    from pathlib import Path

    from app.driver import PlaywrightDriver

    demo = Path(__file__).parents[2] / "backend/src/main/resources/demo-flow.json"
    definition = json.loads(demo.read_text(encoding="utf-8"))["definition"]
    definition["variables"]["baseUrl"] = server
    flow = FlowDef.model_validate(definition)
    events: list[dict] = []

    async def go():
        async def emit(e):
            events.append(e)

        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            ctx = RunContext(run_id=1, flow=flow, driver=PlaywrightDriver(page), emit=emit)
            status = await Engine(ctx).run()
            scan = await PlaywrightDriver(page).scan()
            await browser.close()
            return status, ctx, scan

    status, ctx, scan = asyncio.run(go())
    assert status == "succeeded", [e.get("message") for e in events]
    assert len(ctx.datasets["interventions"]) == 23
    assert scan["tables"][0]["selector"] == "#interventions"
    assert any(c["selector"] == "#next" for c in scan["clickables"])
