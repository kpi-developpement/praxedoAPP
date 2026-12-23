"""Fichiers choisis au lancement : chacun est téléchargé du backend au moment de son tour, puis effacé.
Avec 40 gros fichiers, un seul est donc sur le disque du worker à la fois."""
import asyncio
import hashlib
import http.server
import os
import threading
from pathlib import Path

from app.engine import Engine, RunContext
from app.main import drop_item_file, fetch_item_file
from app.models import FlowDef

CONTENT = {"a.xlsx": os.urandom(3 * 1024 * 1024), "b.xlsx": os.urandom(1024 * 1024), "c.xlsx": b"PK court"}
served: list[str] = []


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        name = self.path.strip("/")
        served.append(name)
        data = CONTENT[name]
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class UploadDriver:
    """Le site : reçoit le fichier ; on vérifie qu'il est bien entier sur le disque à ce moment-là."""

    def __init__(self):
        self.seen: list[tuple[str, bool, int]] = []

    async def upload(self, selector, path, timeout, wait_ms=0):
        p = Path(path)
        self.seen.append((p.name, p.exists(), p.stat().st_size if p.exists() else -1))
        return {"requests": [{"status": 200, "body": "{}"}], "message": "", "timedOut": False}

    async def screenshot(self):
        return None

    async def reload(self, timeout):
        return None

    def __getattr__(self, name):
        async def nothing(*a, **k):
            return None
        return nothing


def test_each_file_is_downloaded_at_its_turn_then_removed(tmp_path):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    rows = []
    for i, name in enumerate(CONTENT):
        sha = hashlib.sha256(CONTENT[name]).hexdigest() if name != "c.xlsx" else "0" * 64  # c : empreinte fausse
        rows.append({"id": name, "nom": name, "dossier": "SAV", "sha256": sha,
                     "chemin": str(tmp_path / f"{i:04d}" / name), "_url": f"{base}/{name}"})
    flow = FlowDef.model_validate({
        "settings": {"defaultDelayMs": 0, "uploadWaitMs": 1000, "recordVideo": False},
        "variables": {"fichiers": rows},
        "steps": [{"id": "l", "type": "loop", "mode": "data", "source": "fichiers", "continueOnError": True,
                   "resultDataset": "résultats", "itemLabel": "{{item.nom}}",
                   "steps": [{"id": "u", "type": "upload", "selector": "#f", "value": "{{item.chemin}}"}]}],
    })
    driver = UploadDriver()
    events = []

    async def emit(e):
        events.append(e)

    ctx = RunContext(run_id=1, flow=flow, driver=driver, emit=emit,
                     fetch_item=lambda item: fetch_item_file(item, emit), drop_item=drop_item_file)
    status = asyncio.run(Engine(ctx).run())
    srv.shutdown()

    # a et b : entiers sur le disque au moment de l'envoi ; c : refusé (copie abîmée), jamais donné au site
    assert driver.seen == [("a.xlsx", True, 3 * 1024 * 1024), ("b.xlsx", True, 1024 * 1024)]
    assert [i["status"] for i in ctx.items] == ["ok", "ok", "failed"]
    assert "abîmé" in ctx.items[2]["detail"]
    assert served == ["a.xlsx", "b.xlsx", "c.xlsx"]          # chaque fichier téléchargé une fois, à son tour
    assert not any(p.is_file() for p in tmp_path.rglob("*"))  # plus rien sur le disque du worker
    assert status == "failed"
    data = [e for e in events if e["type"] == "data"][-1]
    assert all("_url" not in r for r in data["variables"]["fichiers"])  # adresse interne jamais montrée
