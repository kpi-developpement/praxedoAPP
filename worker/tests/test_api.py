from fastapi.testclient import TestClient

from app.config import config
from app.main import app

client = TestClient(app)
AUTH = {"X-Worker-Token": config.worker_token}


def test_health_and_demo_site_are_public():
    assert client.get("/health").json()["status"] == "ok"
    res = client.get("/demo/login.html")
    assert res.status_code == 200
    assert 'id="login-btn"' in res.text


def test_endpoints_require_token():
    assert client.post("/validate", json={"flow": {}}).status_code == 403
    assert client.post("/runs/1/stop", headers={"X-Worker-Token": "bad"}).status_code == 403


def test_validate_reports_errors_with_paths():
    ok = client.post("/validate", headers=AUTH, json={"flow": {"steps": [{"id": "a", "type": "click", "selector": "#x"}]}})
    assert ok.json()["ok"] is True
    bad = client.post("/validate", headers=AUTH, json={"flow": {"steps": [{"id": "a", "type": "teleport"}]}})
    body = bad.json()
    assert body["ok"] is False
    assert body["errors"][0]["path"].startswith("steps.0")


def test_demo_flow_from_backend_is_valid():
    import json
    from pathlib import Path

    demo = Path(__file__).parents[2] / "backend/src/main/resources/demo-flow.json"
    definition = json.loads(demo.read_text(encoding="utf-8"))["definition"]
    res = client.post("/validate", headers=AUTH, json={"flow": definition})
    assert res.json()["ok"] is True, res.json()


def test_stop_unknown_run_is_404():
    assert client.post("/runs/999/stop", headers=AUTH).status_code == 404


def test_scan_without_browser_returns_clear_503(monkeypatch):
    from app import main
    from app.browser import BrowserUnavailable

    async def no_browser():
        raise BrowserUnavailable("Executable doesn't exist — installez Chromium")

    monkeypatch.setattr(main.browsers, "browser", no_browser)
    res = client.post("/scan", headers=AUTH, json={"url": "http://localhost:8000/demo/login.html"})
    assert res.status_code == 503
    assert "installez Chromium" in res.json()["detail"]


def test_selector_from_html_endpoint():
    res = client.post("/selector/from-html", headers=AUTH,
                      json={"html": '<input class="button button-primary" type="submit" value="Suivant">'})
    body = res.json()
    assert body["ok"] is True
    assert body["selector"] == 'input[type="submit"][value="Suivant"]'
    assert body["action"] == "click"
