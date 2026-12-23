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


def test_pasted_html_selectors_in_real_browser(server):
    from app.driver import PlaywrightDriver

    flow = FlowDef.model_validate({
        "startUrl": f"{server}/login.html",
        "settings": {"defaultDelayMs": 100},
        "steps": [
            {"id": "u", "type": "type", "value": "demo",
             "selector": '<input id="username" name="username" autocomplete="off">'},
            {"id": "p", "type": "type", "value": "pw", "selector": '<input id="password" name="password" type="password">'},
            {"id": "b", "type": "click", "selector": '<div><button id="login-btn" type="submit">Se connecter</button></div>'},
            {"id": "w", "type": "waitFor", "selector": "#interventions"},
        ],
    })
    events: list[dict] = []

    async def go():
        async def emit(e):
            events.append(e)

        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            status = await Engine(RunContext(run_id=2, flow=flow, driver=PlaywrightDriver(page), emit=emit)).run()
            await browser.close()
            return status

    assert asyncio.run(go()) == "succeeded", [e.get("message") for e in events]
    assert any("HTML collé → #login-btn" in e.get("message", "") or "HTML collé → button" in e.get("message", "")
               for e in events)


def test_recorder_in_real_browser(server):
    from app.recorder import RecorderSession

    class FakeWs:
        def __init__(self):
            self.messages: list[dict] = []

        async def send_json(self, m):
            self.messages.append(m)

    async def go():
        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            rec = RecorderSession(None)
            ws = FakeWs()
            rec.ws = ws
            await rec.start(browser, f"{server}/login.html", None)
            page = rec.page

            async def center(sel):
                box = await page.locator(sel).bounding_box()
                return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

            # mode sélection : décrit le bouton sans cliquer
            x, y = await center("#login-btn")
            await rec.recorder.handle({"type": "click", "x": x, "y": y})
            picked = [m for m in ws.messages if m["type"] == "picked"][-1]["element"]

            # mode enregistrement : login complet
            await rec.recorder.handle({"type": "mode", "mode": "navigate", "record": True})
            x, y = await center("#username")
            await rec.recorder.handle({"type": "click", "x": x, "y": y})
            for ch in "demo":
                await rec.recorder.handle({"type": "key", "key": ch})
            await rec.recorder.handle({"type": "key", "key": "Tab"})
            for ch in "pw":
                await rec.recorder.handle({"type": "key", "key": ch})
            x, y = await center("#login-btn")
            await rec.recorder.handle({"type": "click", "x": x, "y": y})
            await page.wait_for_url("**/interventions.html*")
            await asyncio.sleep(0.5)
            await rec.close(None)
            await browser.close()
            return picked, ws.messages

    picked, messages = asyncio.run(go())
    assert picked["selector"] == "#login-btn"
    assert picked["action"] == "click"
    steps = [m["step"] for m in messages if m["type"] == "step"]
    assert [(s["type"], s["selector"], s.get("value")) for s in steps] == [
        ("type", 'input[name="username"]', "demo"),
        ("type", 'input[name="password"]', "{{motDePasse}}"),
        ("click", "#login-btn", None),
    ]
    assert any(m["type"] == "frame" for m in messages)


def test_live_view_streams_frames_and_progress(server):
    """Lance le flow de démo via l'API du worker et regarde la vue en direct (WebSocket)."""
    import json
    from pathlib import Path

    import httpx
    import websockets

    from app.config import config

    demo = Path(__file__).parents[2] / "backend/src/main/resources/demo-flow.json"
    definition = json.loads(demo.read_text(encoding="utf-8"))["definition"]
    definition["variables"]["baseUrl"] = server

    async def go():
        base = server.replace("/demo", "")
        async with httpx.AsyncClient() as client:
            res = await client.post(f"{base}/runs", headers={"X-Worker-Token": config.worker_token},
                                    json={"runId": 4242, "flow": definition, "liveKey": "k" * 32})
            assert res.status_code == 202
        url = base.replace("http", "ws") + "/runs/4242/live?key=" + "k" * 32
        kinds, states = set(), set()
        async with websockets.connect(url, max_size=None) as ws:
            try:
                while True:
                    msg = json.loads(await asyncio.wait_for(ws.recv(), 30))
                    kinds.add(msg["type"])
                    if msg["type"] == "event" and msg.get("event") == "progress":
                        states.add(msg.get("state"))
                    if msg["type"] == "end":
                        break
            except websockets.ConnectionClosed:
                pass
        return kinds, states

    kinds, states = asyncio.run(go())
    assert "frame" in kinds
    assert {"running", "done"} <= states


def test_record_once_then_replay_on_changed_slow_page(server, tmp_path):
    """On enregistre le login une fois sur login.html, puis on rejoue en arrière-plan sur login-v2.html :
    autres id/name/classes et formulaire qui n'arrive qu'après 1,5 s. Le rejeu doit passer grâce aux
    références enregistrées, sans jamais montrer le mot de passe."""
    from app.driver import PlaywrightDriver
    from app.recorder import RecorderSession
    from app.reference import PASSWORD_GUARD_JS

    class FakeWs:
        def __init__(self):
            self.messages: list[dict] = []

        async def send_json(self, m):
            self.messages.append(m)

    async def record():
        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            rec = RecorderSession(None, video_dir=str(tmp_path / "rec"))
            ws = FakeWs()
            rec.ws = ws
            await rec.start(browser, f"{server}/login.html", None)
            page = rec.page

            async def center(sel):
                box = await page.locator(sel).bounding_box()
                return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

            await rec.recorder.handle({"type": "mode", "mode": "navigate", "record": True})
            x, y = await center("#username")
            await rec.recorder.handle({"type": "click", "x": x, "y": y})
            for ch in "demo":
                await rec.recorder.handle({"type": "key", "key": ch})
            await rec.recorder.handle({"type": "key", "key": "Tab"})
            for ch in "s3cret":
                await rec.recorder.handle({"type": "key", "key": ch})
            pwd_color = await page.eval_on_selector("#password", "el => getComputedStyle(el).color")
            x, y = await center("#login-btn")
            await rec.recorder.handle({"type": "click", "x": x, "y": y})
            await page.wait_for_url("**/interventions.html*")
            await asyncio.sleep(0.5)
            video = await rec.close(None)
            await browser.close()
            return ws.messages, pwd_color, video

    messages, pwd_color, video = asyncio.run(record())
    steps = [m["step"] for m in messages if m["type"] == "step"]
    assert [s["type"] for s in steps] == ["type", "type", "click"]
    assert pwd_color == "rgba(0, 0, 0, 0)"          # mot de passe invisible dans l'image et la vidéo
    assert steps[1]["value"] == "{{motDePasse}}"     # jamais la vraie valeur
    assert "s3cret" not in str(steps)
    for s in steps:
        assert s["ref"]["fingerprint"], s
        assert len(s["ref"]["candidates"]) >= 1
    assert steps[0]["ref"]["shot"]                   # petite image de l'élément
    assert video and video.endswith(".webm")

    # Rejeu en arrière-plan sur la nouvelle version du site (comme un run du worker)
    for s in steps:
        s.pop("delayBeforeMs", None)
    definition = {
        "startUrl": f"{server}/login-v2.html",
        "variables": {"motDePasse": "s3cret"},
        "settings": {"defaultDelayMs": 0, "stepTimeoutMs": 2500, "retries": 0},
        "steps": [{"id": "open", "type": "navigate", "url": f"{server}/login-v2.html"}] + steps
        + [{"id": "check", "type": "waitFor", "selector": "#interventions"}],
    }
    flow = FlowDef.model_validate(definition)
    events: list[dict] = []

    async def replay():
        async def emit(e):
            events.append(e)

        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            context = await browser.new_context(record_video_dir=str(tmp_path / "run"))
            await context.add_init_script(PASSWORD_GUARD_JS)
            page = await context.new_page()
            ctx = RunContext(run_id=2, flow=flow, driver=PlaywrightDriver(page), emit=emit)
            status = await Engine(ctx).run()
            await context.close()
            await browser.close()
            return status, ctx

    status, ctx = asyncio.run(replay())
    assert status == "succeeded", [e.get("message") for e in events if e["type"] == "log"]
    healed = {h["stepId"] for h in ctx.heals}
    assert healed == {s["id"] for s in steps}, ctx.heals
    assert list((tmp_path / "run").glob("*.webm"))
    data = [e for e in events if e["type"] == "data"][-1]
    assert len(data["heals"]) == 3


def test_recorder_behaves_like_chrome(server):
    """Souris réelle (appui / relâchement), taille de la fenêtre de l'app, boîte de dialogue, copier,
    et actions détectées toutes seules avec le numéro de clic (pour l'image de l'endroit cliqué)."""
    from app.recorder import RecorderSession

    class FakeWs:
        def __init__(self):
            self.messages: list[dict] = []

        async def send_json(self, m):
            self.messages.append(m)

    async def go():
        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()
            rec = RecorderSession(None)
            ws = FakeWs()
            rec.ws = ws
            await rec.start(browser, f"{server}/login.html", None)
            r = rec.recorder
            await r.handle({"type": "viewport", "width": 1000, "height": 640})
            await r.handle({"type": "mode", "mode": "navigate", "record": True})
            page = rec.page
            assert page.viewport_size == {"width": 1000, "height": 640}

            async def center(sel):
                box = await page.locator(sel).bounding_box()
                return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

            x, y = await center("#username")
            await r.handle({"type": "down", "x": x, "y": y, "seq": 1})
            await r.handle({"type": "up", "x": x, "y": y, "click": True, "seq": 1})
            for ch in "demo":
                await r.handle({"type": "key", "key": ch})
            # double-clic : sélectionne le mot, puis Ctrl+C dans l'app renvoie le texte sélectionné
            await r.handle({"type": "down", "x": x, "y": y, "count": 1, "seq": 2})
            await r.handle({"type": "up", "x": x, "y": y, "count": 1, "click": True, "seq": 2})
            await r.handle({"type": "down", "x": x, "y": y, "count": 2, "seq": 3})
            await r.handle({"type": "up", "x": x, "y": y, "count": 2, "click": True, "seq": 3})
            await r.handle({"type": "copy"})
            # une boîte confirm() du site : l'app répond OK
            await page.evaluate("""() => { const b = document.createElement('button'); b.id = 'ask'; b.textContent = 'Vraiment ?';
                b.onclick = () => { document.body.dataset.answer = confirm('Continuer ?') ? 'oui' : 'non'; };
                document.querySelector('main').appendChild(b); }""")
            x2, y2 = await center("#ask")

            async def answer():
                for _ in range(100):
                    if any(m["type"] == "dialog" for m in ws.messages):
                        await rec.answer_dialog(True, None)
                        return
                    await asyncio.sleep(0.05)

            task = asyncio.create_task(answer())
            await r.handle({"type": "down", "x": x2, "y": y2, "seq": 4})
            await r.handle({"type": "up", "x": x2, "y": y2, "click": True, "seq": 4})
            await task
            answer_value = await page.evaluate("() => document.body.dataset.answer")
            frames = [m for m in ws.messages if m["type"] == "frame"]
            await asyncio.sleep(0.3)
            await rec.close(None)
            await browser.close()
            return ws.messages, answer_value, frames

    messages, answer_value, frames = asyncio.run(go())
    steps = [m["step"] for m in messages if m["type"] == "step"]
    assert [(s["type"], s.get("seq")) for s in steps] == [("type", 1), ("click", 4)], steps
    assert steps[0]["value"] == "demo"
    assert {"type": "clipboard", "text": "demo"} in messages
    assert any(m["type"] == "dialog" and m["message"] == "Continuer ?" for m in messages)
    assert answer_value == "oui"
    assert frames and frames[-1]["width"] == 1000


def test_multi_page_login_record_then_insert_in_the_middle(server):
    """Connexion en deux pages. 1) L'identifiant est tapé sans clic (champ actif d'office) : il doit devenir un step.
    2) Ajout au milieu : le navigateur rejoue les steps d'avant et s'arrête sur la page du mot de passe,
    puis les nouvelles actions sont enregistrées. 3) Si un step d'avant échoue, l'utilisateur garde la main."""
    from app.models import FlowDef as Def
    from app.recorder import RecorderSession

    class FakeWs:
        def __init__(self):
            self.messages: list[dict] = []

        async def send_json(self, m):
            self.messages.append(m)

    async def center(page, sel):
        box = await page.locator(sel).bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    async def click(rec, sel, seq):
        x, y = await center(rec.page, sel)
        await rec.recorder.handle({"type": "down", "x": x, "y": y, "seq": seq})
        await rec.recorder.handle({"type": "up", "x": x, "y": y, "click": True, "seq": seq})

    async def go():
        async with playwright.async_playwright() as p:
            browser = await p.chromium.launch()

            # 1) enregistrement complet
            rec = RecorderSession(None)
            ws = FakeWs()
            rec.ws = ws
            await rec.start(browser, f"{server}/login-user.html", None)
            await rec.recorder.handle({"type": "mode", "mode": "navigate", "record": True})
            await rec.page.wait_for_selector("#identifier")
            for ch in "demo":  # pas de clic : le champ a l'autofocus
                await rec.recorder.handle({"type": "key", "key": ch})
            await click(rec, 'input[value="Suivant"]', 1)
            await rec.page.wait_for_url("**/login-pass.html*")
            await rec.page.wait_for_selector("#pass")
            await click(rec, "#pass", 2)
            for ch in "s3cret":
                await rec.recorder.handle({"type": "key", "key": ch})
            await click(rec, 'input[value="Vérifier"]', 3)
            await rec.page.wait_for_url("**/interventions.html*")
            await asyncio.sleep(0.3)
            await rec.close(None)
            recorded = [m["step"] for m in ws.messages if m["type"] == "step"]

            # 2) ajout au milieu : rejoue les 2 premiers steps, puis la main est sur la page du mot de passe
            replay = Def.model_validate({"startUrl": f"{server}/login-user.html Connexion - Démo",
                                         "steps": recorded[:2], "variables": {"motDePasse": "s3cret"}})
            rec2 = RecorderSession(None)
            ws2 = FakeWs()
            rec2.ws = ws2
            rec2.replay = replay
            await rec2.start(browser, "about:blank", None)
            ok = await rec2.prepare()
            url_after_prep = rec2.page.url
            await rec2.recorder.handle({"type": "mode", "mode": "navigate", "record": True})
            await click(rec2, "#pass", 1)
            for ch in "s3cret":
                await rec2.recorder.handle({"type": "key", "key": ch})
            await click(rec2, 'input[value="Vérifier"]', 2)
            await rec2.page.wait_for_url("**/interventions.html*")
            await asyncio.sleep(0.3)
            await rec2.close(None)

            # 3) un step d'avant qui échoue
            broken = Def.model_validate({"startUrl": f"{server}/login-user.html", "settings": {"stepTimeoutMs": 1500},
                                         "steps": [{"id": "x", "type": "click", "selector": "#nexiste-pas"}]})
            rec3 = RecorderSession(None)
            ws3 = FakeWs()
            rec3.ws = ws3
            rec3.replay = broken
            await rec3.start(browser, "about:blank", None)
            ok3 = await rec3.prepare()
            await rec3.close(None)
            await browser.close()
            return recorded, ok, url_after_prep, ws2.messages, ok3, ws3.messages

    recorded, ok, url_after_prep, msgs2, ok3, msgs3 = asyncio.run(go())
    assert [(s["type"], s.get("seq")) for s in recorded] == [("type", None), ("click", 1), ("type", 2), ("click", 3)], recorded
    assert recorded[0]["value"] == "demo"
    assert recorded[2]["value"] == "{{motDePasse}}"
    assert "s3cret" not in str(recorded)

    assert ok and url_after_prep.endswith("login-pass.html")
    prep = [m for m in msgs2 if m["type"] == "prep"]
    assert prep[0]["state"] == "start" and prep[0]["total"] == 2 and prep[-1] == {**prep[-1], "state": "done", "ok": True}
    new_steps = [m["step"] for m in msgs2 if m["type"] == "step"]
    assert [s["type"] for s in new_steps] == ["type", "click"]  # rien des steps rejoués
    assert "s3cret" not in str(msgs2)

    assert not ok3
    done3 = [m for m in msgs3 if m["type"] == "prep"][-1]
    assert done3["ok"] is False and done3["error"]


def test_file_template_on_dashboard_imitation_with_expired_certificate(tmp_path):
    """Le flow prêt à l'emploi (Données Zouheir) sur une imitation locale du dashboard en HTTPS avec un
    certificat expiré : connexion, un fichier par tour depuis plusieurs dossiers (accents, « & »),
    un fichier refusé qui n'arrête pas les autres et n'est envoyé qu'une fois, résultat de chaque fichier.
    Le certificat invalide n'est accepté que pour le site du flow."""
    import json
    import threading
    from pathlib import Path

    from app.browser import BrowserManager
    from app.driver import PlaywrightDriver

    from .fixtures import dashboard

    cert, key = dashboard.expired_certificate(tmp_path)
    srv = uvicorn.Server(uvicorn.Config(dashboard.app, host="127.0.0.1", port=8767, log_level="warning",
                                       ssl_certfile=cert, ssl_keyfile=key))
    threading.Thread(target=srv.run, daemon=True).start()
    time.sleep(1.5)

    files = []
    for folder, names in [("Perf global", ["a.xlsx"]), ("Délai REE & audit", ["fichier-refuse.xlsx", "données été.xlsx"])]:
        (tmp_path / folder).mkdir()
        for n in names:
            (tmp_path / folder / n).write_bytes(b"PK fake excel")
            files.append({"id": n, "nom": n, "dossier": folder, "sha256": "x", "chemin": str(tmp_path / folder / n)})

    template = json.loads((Path(__file__).parents[2] / "backend/src/main/resources/templates/mig-dashboard-zouheir.json")
                          .read_text(encoding="utf-8"))["definition"]

    def flow(success: str):
        d = json.loads(json.dumps(template))
        d["startUrl"] = "https://127.0.0.1:8767/"
        d["settings"].update({"allowInvalidCertHosts": ["127.0.0.1"], "defaultDelayMs": 100, "stepTimeoutMs": 6000})
        d["variables"].update({"identifiant": "zouheir", "motDePasse": "pw", "messageSucces": success, "fichiers": files})
        return FlowDef.model_validate(d)

    async def run(definition):
        events: list[dict] = []

        async def emit(e):
            events.append(e)

        mgr = BrowserManager()
        try:
            async with mgr.page(None, use_session=False, save_session=False,
                                insecure_hosts=definition.settings.allowInvalidCertHosts) as page:
                ctx = RunContext(run_id=1, flow=definition, driver=PlaywrightDriver(page), emit=emit)
                status = await Engine(ctx).run()
                # un autre site ne peut pas être ouvert dans ce flow
                try:
                    await page.goto("https://localhost:8767/", timeout=5000)
                    other = "ouvert"
                except Exception as exc:  # noqa: BLE001
                    other = str(exc)
        finally:
            await mgr.close()
        return status, ctx, events, other

    status, ctx, events, other = asyncio.run(run(flow("text=importé avec succès")))
    srv.should_exit = True
    results = [(i["nom"], i["status"]) for i in ctx.items]
    assert results == [("a.xlsx", "ok"), ("fichier-refuse.xlsx", "failed"), ("données été.xlsx", "ok")], \
        [e.get("message") for e in events if e["type"] == "log"]
    assert dashboard.received == ["a.xlsx", "fichier-refuse.xlsx", "données été.xlsx"]  # chacun une seule fois
    assert status == "failed"  # un fichier en échec : le run ne se dit pas « réussi »
    assert "1 en échec sur 3" in (ctx.items and [e for e in events if e["type"] == "status"][-1]["error"])
    assert [r["Résultat"] for r in ctx.datasets["résultats"]] == ["Réussi", "Échec", "Réussi"]
    assert "ERR_BLOCKED_BY_CLIENT" in other

    # Sans message de réussite défini : envoyé mais « à vérifier », jamais compté comme réussi
    dashboard.received.clear()
    srv2 = uvicorn.Server(uvicorn.Config(dashboard.app, host="127.0.0.1", port=8768, log_level="warning",
                                        ssl_certfile=cert, ssl_keyfile=key))
    threading.Thread(target=srv2.run, daemon=True).start()
    time.sleep(1.5)
    second = flow("")
    second.startUrl = "https://127.0.0.1:8768/"
    status2, ctx2, _, _ = asyncio.run(run(second))
    srv2.should_exit = True
    # Sans message défini, le bot suit la réponse du site : 200 = reçu, 422 = refusé (jamais compté réussi)
    assert [i["status"] for i in ctx2.items] == ["ok", "failed", "ok"]
    assert "422" in ctx2.items[1]["detail"]
    assert status2 == "failed"
    assert dashboard.received == ["a.xlsx", "fichier-refuse.xlsx", "données été.xlsx"]  # jamais renvoyé


def test_two_people_launch_the_same_file_flow_at_the_same_time(tmp_path):
    """Ouail et Zouheir lancent le même flow en même temps, chacun avec ses fichiers et son compte :
    deux navigateurs séparés, chaque fichier envoyé une fois, par le bon compte, et chaque run ne voit
    que ses propres fichiers et résultats."""
    import json
    import threading
    from pathlib import Path

    from app.browser import BrowserManager
    from app.driver import PlaywrightDriver

    from .fixtures import dashboard

    cert, key = dashboard.expired_certificate(tmp_path)
    srv = uvicorn.Server(uvicorn.Config(dashboard.app, host="127.0.0.1", port=8769, log_level="warning",
                                       ssl_certfile=cert, ssl_keyfile=key))
    threading.Thread(target=srv.run, daemon=True).start()
    time.sleep(1.5)
    dashboard.received.clear()
    dashboard.received_by.clear()

    template = json.loads((Path(__file__).parents[2] / "backend/src/main/resources/templates/mig-dashboard-zouheir.json")
                          .read_text(encoding="utf-8"))["definition"]

    def flow(user: str, names: list[str]) -> FlowDef:
        folder = tmp_path / f"pc-{user}" / "SAV"
        folder.mkdir(parents=True)
        files = []
        for n in names:
            (folder / n).write_bytes(b"PK fake excel")
            files.append({"id": n, "nom": n, "dossier": "SAV", "sha256": "x", "chemin": str(folder / n)})
        d = json.loads(json.dumps(template))
        d["startUrl"] = "https://127.0.0.1:8769/"
        d["settings"].update({"allowInvalidCertHosts": ["127.0.0.1"], "defaultDelayMs": 80, "stepTimeoutMs": 6000})
        d["variables"].update({"identifiant": user, "motDePasse": "pw", "messageSucces": "text=importé avec succès",
                               "fichiers": files})
        return FlowDef.model_validate(d)

    mgr = BrowserManager()

    async def one(run_id: int, definition: FlowDef):
        async def emit(_):
            return None
        async with mgr.page("flow-9", use_session=False, save_session=False,
                            insecure_hosts=definition.settings.allowInvalidCertHosts) as page:
            ctx = RunContext(run_id=run_id, flow=definition, driver=PlaywrightDriver(page), emit=emit)
            status = await Engine(ctx).run()
        return status, ctx

    async def both():
        try:
            return await asyncio.gather(one(1, flow("ouail", ["o1.xlsx", "o2.xlsx", "o3.xlsx"])),
                                        one(2, flow("zouheir", ["z1.xlsx", "z2.xlsx"])))
        finally:
            await mgr.close()

    (s1, c1), (s2, c2) = asyncio.run(both())
    srv.should_exit = True
    assert (s1, s2) == ("succeeded", "succeeded")
    assert [i["nom"] for i in c1.items] == ["o1.xlsx", "o2.xlsx", "o3.xlsx"]
    assert [i["nom"] for i in c2.items] == ["z1.xlsx", "z2.xlsx"]
    assert all(i["status"] == "ok" for i in c1.items + c2.items)
    # chaque fichier une seule fois, envoyé par le compte de la personne qui l'a choisi
    assert sorted(dashboard.received_by) == sorted([("ouail", "o1.xlsx"), ("ouail", "o2.xlsx"), ("ouail", "o3.xlsx"),
                                                   ("zouheir", "z1.xlsx"), ("zouheir", "z2.xlsx")])
    assert len(c1.datasets["résultats"]) == 3 and len(c2.datasets["résultats"]) == 2



def test_upload_waits_for_the_site_answer_without_success_message(tmp_path):
    """Sans message de réussite : envoi lent (on attend, on ne coupe pas), erreur serveur 500, fichier refusé,
    accepté sans message, et site qui ne répond rien. Statut honnête, capture avant actualisation, et
    message du site proposé comme message de réussite."""
    import json
    import threading
    from pathlib import Path

    from app.browser import BrowserManager
    from app.driver import PlaywrightDriver

    from .fixtures import dashboard

    cert, key = dashboard.expired_certificate(tmp_path)
    srv = uvicorn.Server(uvicorn.Config(dashboard.app, host="127.0.0.1", port=8770, log_level="warning",
                                       ssl_certfile=cert, ssl_keyfile=key))
    threading.Thread(target=srv.run, daemon=True).start()
    time.sleep(1.5)
    dashboard.received.clear()

    names = ["gros-lent.xlsx", "panne-erreur500.xlsx", "fichier-refuse.xlsx", "ok-muet.xlsx", "local.xlsx", "normal.xlsx"]
    (tmp_path / "SAV").mkdir()
    files = []
    for n in names:
        (tmp_path / "SAV" / n).write_bytes(b"PK fake excel" * 1000)
        files.append({"id": n, "nom": n, "dossier": "SAV", "sha256": "x", "chemin": str(tmp_path / "SAV" / n)})

    d = json.loads((Path(__file__).parents[2] / "backend/src/main/resources/templates/mig-dashboard-zouheir.json")
                   .read_text(encoding="utf-8"))["definition"]
    d["startUrl"] = "https://127.0.0.1:8770/"
    d["settings"].update({"allowInvalidCertHosts": ["127.0.0.1"], "defaultDelayMs": 80, "stepTimeoutMs": 6000,
                          "uploadWaitMs": 20000})
    d["variables"].update({"identifiant": "z", "motDePasse": "pw", "messageSucces": "", "fichiers": files})
    definition = FlowDef.model_validate(d)

    async def run():
        events: list[dict] = []

        async def emit(e):
            events.append(e)
        mgr = BrowserManager()
        try:
            async with mgr.page(None, use_session=False, save_session=False, insecure_hosts=["127.0.0.1"]) as page:
                ctx = RunContext(run_id=1, flow=definition, driver=PlaywrightDriver(page), emit=emit)
                status = await Engine(ctx).run()
        finally:
            await mgr.close()
        return status, ctx, events

    status, ctx, events = asyncio.run(run())
    srv.should_exit = True
    logs = [e for e in events if e["type"] == "log"]
    got = {i["nom"]: i for i in ctx.items}
    assert [got[n]["status"] for n in names] == ["ok", "failed", "failed", "ok", "unconfirmed", "ok"], \
        [(i["nom"], i["status"], i["detail"]) for i in ctx.items]
    assert "500" in got["panne-erreur500.xlsx"]["detail"] and "base indisponible" in got["panne-erreur500.xlsx"]["detail"]
    assert "fichier refusé" in got["fichier-refuse.xlsx"]["detail"]
    assert got["gros-lent.xlsx"]["ms"] >= 4000          # on a attendu la fin de l'envoi lent
    assert "importé avec succès" in got["normal.xlsx"]["siteMessage"]
    assert got["ok-muet.xlsx"]["http"] == 200
    # chaque fichier envoyé une seule fois (pas de nouvel envoi automatique après un refus), local jamais reçu
    assert dashboard.received == ["gros-lent.xlsx", "panne-erreur500.xlsx", "fichier-refuse.xlsx", "ok-muet.xlsx", "normal.xlsx"]
    # capture prise pour chaque fichier refusé ou incertain, avant l'actualisation
    for n in ("panne-erreur500.xlsx", "fichier-refuse.xlsx", "local.xlsx"):
        assert any(f"« SAV / {n} »" in e["message"] and e.get("screenshot") for e in logs), n
    assert status == "failed"
    assert any(e["message"].startswith("▶ Fichier 1/6 : SAV / gros-lent.xlsx") for e in logs)



def test_big_excel_files_go_to_the_site_whole(tmp_path):
    """Fichiers de la taille réelle (Excel de 150 000 lignes x 120 colonnes ≈ 120 Mo) : le site les reçoit
    entiers, le robot attend la fin de chaque envoi, et la mémoire n'est pas en cause (fichiers sur disque)."""
    import json
    import os
    import threading
    from pathlib import Path

    from app.browser import BrowserManager
    from app.driver import PlaywrightDriver

    from .fixtures import dashboard

    cert, key = dashboard.expired_certificate(tmp_path)
    srv = uvicorn.Server(uvicorn.Config(dashboard.app, host="127.0.0.1", port=8771, log_level="warning",
                                       ssl_certfile=cert, ssl_keyfile=key))
    threading.Thread(target=srv.run, daemon=True).start()
    time.sleep(1.5)
    dashboard.received.clear()
    dashboard.received_sizes.clear()

    size = 120 * 1024 * 1024
    (tmp_path / "Perf global").mkdir()
    files = []
    for n in ["gros-1.xlsx", "gros-2.xlsx"]:
        p = tmp_path / "Perf global" / n
        with p.open("wb") as out:
            for _ in range(size // (8 << 20)):
                out.write(os.urandom(8 << 20))
        files.append({"id": n, "nom": n, "dossier": "Perf global", "sha256": "x", "chemin": str(p)})

    d = json.loads((Path(__file__).parents[2] / "backend/src/main/resources/templates/mig-dashboard-zouheir.json")
                   .read_text(encoding="utf-8"))["definition"]
    d["startUrl"] = "https://127.0.0.1:8771/"
    d["settings"].update({"allowInvalidCertHosts": ["127.0.0.1"], "defaultDelayMs": 80, "stepTimeoutMs": 8000,
                          "uploadWaitMs": 240000, "recordVideo": False})
    d["variables"].update({"identifiant": "z", "motDePasse": "pw", "messageSucces": "", "fichiers": files})
    definition = FlowDef.model_validate(d)

    async def run():
        async def emit(_):
            return None
        mgr = BrowserManager()
        try:
            async with mgr.page(None, use_session=False, save_session=False, insecure_hosts=["127.0.0.1"]) as page:
                ctx = RunContext(run_id=1, flow=definition, driver=PlaywrightDriver(page), emit=emit)
                status = await Engine(ctx).run()
        finally:
            await mgr.close()
        return status, ctx

    started = time.monotonic()
    status, ctx = asyncio.run(run())
    srv.should_exit = True
    print(f"2 fichiers de 120 Mo envoyés au site en {time.monotonic() - started:.1f} s")
    assert status == "succeeded", [(i["nom"], i["status"], i["detail"]) for i in ctx.items]
    assert [i["status"] for i in ctx.items] == ["ok", "ok"]
    assert dashboard.received_sizes == {"gros-1.xlsx": size, "gros-2.xlsx": size}
