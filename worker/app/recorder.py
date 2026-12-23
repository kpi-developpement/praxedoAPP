"""Enregistreur en direct.

Le worker ouvre le site dans son Chromium et envoie l'image de la page à l'app (screencast).
L'app renvoie la souris (appui, déplacement, relâchement : clics, double-clics, glisser, sélection de texte),
le clavier, le presse-papiers et la taille de sa fenêtre. Deux modes :
  - « navigate » (par défaut) : on utilise le site comme dans Chrome ; si record=True (par défaut dans l'app),
    chaque action devient un step, sans rien changer.
  - « pick » (outil « Choisir un élément ») : un clic ne clique pas, il décrit l'élément visé
    (l'app propose Cliquer, Saisir, Extraire, Attendre...).

Les sélecteurs viennent du même moteur que le HTML collé (htmlsel.convert), en gardant le premier candidat
unique sur la page. Un mot de passe n'est jamais lu : il devient toujours une variable {{...}}.
"""
from __future__ import annotations

import asyncio
import base64
import logging
import re
import secrets
import time
from typing import Any, Awaitable, Callable

from .driver import JS_DIR, SELECTOR_JS
from .htmlsel import convert, suggested_action
from .reference import PASSWORD_GUARD_JS, build_ref, element_shot

log = logging.getLogger("praxedo.worker.recorder")

INSPECT_JS = "(arg) => {\n" + SELECTOR_JS + "\nreturn (\n" + (JS_DIR / "inspect.js").read_text(encoding="utf-8") + "\n)(arg);\n}"
OVERLAY_JS = (JS_DIR / "overlay.js").read_text(encoding="utf-8")

MAX_DELAY_MS = 5000
VIEWPORT = {"width": 1280, "height": 800}
MIN_VIEWPORT = (640, 400)
MAX_VIEWPORT = (1920, 1200)

CURSOR_JS = """([x, y]) => {
  const el = document.elementFromPoint(x, y);
  if (!el) return "default";
  const c = getComputedStyle(el).cursor;
  if (c && c !== "auto") return c;
  if (el.closest("a[href], button, [role=button], label[for], summary, select")) return "pointer";
  if (el.closest("input:not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]), textarea, [contenteditable=true]")) return "text";
  return "default";
}"""
KEYS_THAT_LEAVE_FIELD = {"Enter", "Tab", "Escape"}

SendFn = Callable[[dict[str, Any]], Awaitable[None]]


def _new_id() -> str:
    return secrets.token_hex(4)


def variable_name(info: dict) -> str:
    """Nom de variable lisible pour un champ (motDePasse, email...)."""
    if info.get("isPassword"):
        return "motDePasse"
    base = info.get("label") or ""
    words = re.findall(r"[A-Za-z0-9]+", base.encode("ascii", "ignore").decode())
    if not words:
        return "valeur"
    return words[0].lower() + "".join(w.capitalize() for w in words[1:4])


class Recorder:
    """Logique de l'enregistreur, indépendante du transport (WebSocket) pour être testable."""

    def __init__(self, page: Any, send: SendFn):
        self.page = page
        self.send = send
        self.mode = "pick"  # l'app envoie le mode voulu dès la connexion (naviguer + enregistrer)
        self.record = False
        self.pending: dict | None = None      # élément sous le dernier appui de souris (avant que la page change)
        self.last_click: dict | None = None   # dernier step « cliquer » proposé (devient « envoyer un fichier » si besoin)
        self.cursor = "default"
        self.last_cursor_check = 0.0
        self.on_viewport: Callable[[int, int], Awaitable[None]] | None = None
        self.focused: dict | None = None
        self.last_action = time.monotonic()
        self.variables: dict[str, str] = {}
        self.linked_flow: int | None = None

    # ---------------------------------------------------------------- sélecteurs

    async def inspect(self, x: float | None = None, y: float | None = None, active: bool = False) -> dict | None:
        try:
            info = await self.page.evaluate(INSPECT_JS, {"x": x, "y": y, "active": active})
        except Exception as exc:  # noqa: BLE001 - page en cours de navigation
            log.debug("inspect impossible: %s", exc)
            return None
        if not info:
            return None
        selector, reason, candidates = await self.choose_selector(info)
        info.update({
            "selector": selector,
            "reason": reason,
            "candidates": candidates,
            "action": "select" if info.get("isSelect") else ("type" if info.get("isTextField") else suggested_action_of(info)),
            "description": describe_info(info),
        })
        # Référence pour le rejeu : autres sélecteurs, empreinte et petite capture de l'élément
        info["ref"] = build_ref(info, await element_shot(self.page, info.get("box")))
        return info

    async def count(self, selector: str) -> int:
        try:
            return await self.page.locator(selector).count()
        except Exception:  # noqa: BLE001 - sélecteur non valide pour cette page
            return 0

    async def choose_selector(self, info: dict) -> tuple[str, str, list[dict]]:
        conv = convert(info["html"])
        checked = []
        for cand in conv.candidates[:8]:
            n = await self.count(cand["selector"])
            checked.append({**cand, "count": n})
            if n == 1:
                return cand["selector"], cand["reason"], checked
        return info["pathSelector"], "chemin dans la page (aucun attribut unique)", checked

    # ---------------------------------------------------------------- steps

    def delay(self) -> int:
        now = time.monotonic()
        ms = int((now - self.last_action) * 1000)
        self.last_action = now
        return min(max(ms // 100 * 100, 0), MAX_DELAY_MS)

    async def emit_step(self, step: dict):
        # seq : numéro de l'appui de souris dans l'app, pour y accrocher l'image de l'endroit cliqué
        if step.get("seq") is None:
            step.pop("seq", None)
        step.setdefault("id", _new_id())
        step["delayBeforeMs"] = self.delay()
        await self.send({"type": "step", "step": step})

    async def flush_field(self):
        """Quand on quitte un champ, on enregistre ce qui a été saisi (Saisir du texte)."""
        field, self.focused = self.focused, None
        if not field or not self.record:
            return
        if field["isPassword"]:
            # On ne lit jamais le mot de passe : seulement s'il a été rempli.
            try:
                length = await self.page.locator(field["selector"]).first.evaluate("el => (el.value || '').length")
            except Exception:  # noqa: BLE001 - la page a changé (ex: formulaire envoyé)
                length = 1
            if not length:
                return
            name = field["variable"]
            self.variables.setdefault(name, "")
            await self.emit_step({"type": "type", "selector": field["selector"], "value": "{{" + name + "}}",
                                  "label": field["label"] or "Mot de passe", "ref": field.get("ref"), "seq": field.get("seq")})
            await self.send({"type": "variable", "name": name})
            return
        try:
            value = await self.page.locator(field["selector"]).first.input_value(timeout=1000)
        except Exception:  # noqa: BLE001 - la page a changé
            return
        if value != field["initial"]:
            await self.emit_step({"type": "type", "selector": field["selector"], "value": value,
                                  "label": field["label"] or None, "ref": field.get("ref"), "seq": field.get("seq")})

    async def track_focus(self, seq: Any = None):
        info = await self.inspect(active=True)
        if info and info.get("isTextField"):
            self.focused = {
                "seq": seq,
                "selector": info["selector"],
                "isPassword": bool(info.get("isPassword")),
                "initial": info.get("value", ""),
                "label": info.get("label") or "",
                "variable": variable_name(info),
                "ref": info.get("ref"),
            }

    # ---------------------------------------------------------------- messages de l'app

    async def handle(self, msg: dict):
        kind = msg.get("type")
        page = self.page
        if kind == "mode":
            self.mode = msg.get("mode", self.mode)
            self.record = bool(msg.get("record", self.record))
            await self.apply_highlight()
            if self.record:
                self.last_action = time.monotonic()
                await self.track_focus()
            return
        if kind == "move":
            await page.mouse.move(msg["x"], msg["y"])
            await self.update_cursor(msg["x"], msg["y"])
            return
        if kind == "down":
            await self.down(msg)
            return
        if kind == "up":
            await self.up(msg)
            return
        if kind == "viewport":
            w = int(min(max(msg.get("width", VIEWPORT["width"]), MIN_VIEWPORT[0]), MAX_VIEWPORT[0]))
            h = int(min(max(msg.get("height", VIEWPORT["height"]), MIN_VIEWPORT[1]), MAX_VIEWPORT[1]))
            await page.set_viewport_size({"width": w, "height": h})
            if self.on_viewport:
                await self.on_viewport(w, h)
            return
        if kind == "forward":
            await self.flush_field()
            await page.go_forward(wait_until="domcontentloaded")
            return
        if kind == "copy":
            # Ctrl+C dans l'app : on renvoie le texte sélectionné sur la page pour le presse-papiers de l'utilisateur
            try:
                text = await page.evaluate("() => { const a = document.activeElement; "
                                           "if (a && 'selectionStart' in a && a.type !== 'password') "
                                           "return a.value.substring(a.selectionStart, a.selectionEnd); "
                                           "return String(getSelection() || ''); }")
            except Exception:  # noqa: BLE001
                text = ""
            await self.send({"type": "clipboard", "text": text or ""})
            return
        if kind == "dblclick":
            await page.mouse.dblclick(msg["x"], msg["y"])
            return
        if kind == "wheel":
            await page.mouse.wheel(msg.get("dx", 0), msg.get("dy", 0))
            return
        if kind == "click":
            await self.click(msg["x"], msg["y"], msg.get("seq"))
            return
        if kind == "select":
            await self.flush_field()
            await page.locator(msg["selector"]).first.select_option(value=msg["value"])
            if self.record:
                await self.emit_step({"type": "select", "selector": msg["selector"], "value": msg.get("label") or msg["value"],
                                      "label": msg.get("fieldLabel") or None, "ref": msg.get("ref")})
            return
        if kind == "key":
            await self.key(msg["key"])
            return
        if kind == "text":
            if self.record and not self.focused:
                await self.track_focus()
            await page.keyboard.insert_text(msg.get("text", ""))
            return
        if kind == "goto":
            await self.flush_field()
            url = msg["url"]
            if self.record:
                await self.emit_step({"type": "navigate", "url": url})
            await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
            return
        if kind == "back":
            await self.flush_field()
            await page.go_back(wait_until="domcontentloaded")
            return
        if kind == "reload":
            await self.flush_field()
            if self.record:
                await self.emit_step({"type": "refresh"})
            await page.reload(wait_until="domcontentloaded")
            return
        if kind == "perform":
            # Action choisie dans le menu du mode sélection : on la fait aussi sur la page pour continuer.
            loc = page.locator(msg["selector"]).first
            action = msg.get("action")
            if action == "click":
                await loc.click(timeout=10_000)
            elif action == "type":
                await loc.fill(msg.get("value", ""), timeout=10_000)
            elif action == "select":
                await loc.select_option(value=msg.get("value"), timeout=10_000)
            elif action == "hover":
                await loc.hover(timeout=10_000)
            return
        if kind == "linkFlow":
            # Le flow vient d'être enregistré : la vidéo de l'enregistrement lui sera attachée à la fermeture.
            self.linked_flow = msg.get("flowId")
            return
        if kind == "test":
            await self.send({"type": "tested", "selector": msg["selector"], "count": await self.count(msg["selector"])})
            return
        if kind == "inspect":
            await self.send({"type": "picked", "element": await self.inspect(msg["x"], msg["y"]), "x": msg["x"], "y": msg["y"]})
            return

    async def click(self, x: float, y: float, seq: Any = None):
        """Clic simple (ancien message « click ») : appui + relâchement au même endroit."""
        await self.down({"x": x, "y": y, "seq": seq})
        await self.up({"x": x, "y": y, "click": True, "seq": seq})

    async def down(self, msg: dict):
        x, y = msg["x"], msg["y"]
        button = msg.get("button", "left")
        count = int(msg.get("count", 1) or 1)
        self.pending = None
        if self.mode == "pick":
            return
        if count == 1 and button == "left":
            await self.flush_field()
            # On décrit l'élément AVANT d'appuyer : le clic peut changer la page.
            info = await self.inspect(x, y)
            if info and info.get("isSelect"):
                # La liste déroulante native n'apparaît pas dans l'image : l'app affiche les options.
                await self.send({"type": "selectOptions", "element": info, "x": x, "y": y})
                return
            self.pending = {"info": info, "seq": msg.get("seq"), "x": x, "y": y}
        await self.page.mouse.move(x, y)
        await self.page.mouse.down(button=button, click_count=count)

    async def up(self, msg: dict):
        x, y = msg["x"], msg["y"]
        button = msg.get("button", "left")
        count = int(msg.get("count", 1) or 1)
        if self.mode == "pick":
            if msg.get("click", True):
                info = await self.inspect(x, y)
                await self.send({"type": "picked", "element": info, "x": x, "y": y})
            return
        pending, self.pending = self.pending, None
        if pending is None and count == 1 and button == "left":
            return  # appui sur une liste déroulante : l'app a affiché les options
        await self.page.mouse.move(x, y)
        info = pending["info"] if pending else None
        is_click = bool(msg.get("click", True)) and count == 1 and button == "left"
        if is_click and info and info.get("isFrame"):
            await self.send({"type": "info", "message": "Élément dans une iframe : non géré pour l'instant, l'action n'est pas enregistrée."})
        elif is_click and self.record and info and not info.get("isTextField"):
            step = {"type": "click", "selector": info["selector"],
                    "label": (info.get("text") or info.get("label") or None), "ref": info.get("ref"),
                    "seq": pending.get("seq")}
            await self.emit_step(step)
            self.last_click = {k: v for k, v in step.items() if k != "seq"}
        await self.page.mouse.up(button=button, click_count=count)
        if is_click:
            await self.track_focus(pending.get("seq") if pending else None)

    async def update_cursor(self, x: float, y: float):
        """Forme du curseur sous la souris (main sur un lien, barre sur un champ...), comme dans Chrome."""
        now = time.monotonic()
        if now - self.last_cursor_check < 0.12:
            return
        self.last_cursor_check = now
        try:
            cursor = await self.page.evaluate(CURSOR_JS, [x, y])
        except Exception:  # noqa: BLE001 - page en cours de navigation
            return
        if cursor != self.cursor:
            self.cursor = cursor
            await self.send({"type": "cursor", "cursor": cursor})

    async def apply_highlight(self):
        """Le cadre bleu sur l'élément survolé ne sert qu'à l'outil « Choisir un élément »."""
        try:
            await self.page.evaluate("(on) => { window.__praxedoHighlight = on; "
                                     "if (!on) { for (const id of ['__praxedo_box', '__praxedo_tip']) "
                                     "{ const e = document.getElementById(id); if (e) e.style.display = 'none'; } } }",
                                     self.mode == "pick")
        except Exception:  # noqa: BLE001
            pass

    async def key(self, key: str):
        if self.record and not self.focused and (len(key) == 1 or key in ("Backspace", "Delete")):
            # Champ déjà actif sans clic (autofocus du site, ex : identifiant sur une page de connexion) :
            # on note sa valeur AVANT de taper, sinon la saisie ne deviendrait jamais un step.
            await self.track_focus()
        if key in KEYS_THAT_LEAVE_FIELD and self.focused:
            selector, ref = self.focused["selector"], self.focused.get("ref")
            await self.flush_field()
            if self.record and key == "Enter":
                await self.emit_step({"type": "press", "key": "Enter", "selector": selector, "ref": ref})
        if len(key) == 1:
            # type() gère tous les caractères (é, à, ç, € du clavier AZERTY), press() seulement les touches connues
            await self.page.keyboard.type(key)
        else:
            await self.page.keyboard.press(key)
        if key == "Tab":
            await self.track_focus()


def suggested_action_of(info: dict) -> str | None:
    from .htmlsel import parse

    nodes = parse(info.get("html", ""))
    return suggested_action(nodes[0]) if nodes else None


def describe_info(info: dict) -> str:
    label = info.get("text") or info.get("label") or ""
    kind = info.get("type")
    return f"<{info['tag']}{' type=' + chr(34) + kind + chr(34) if kind else ''}>" + (f" « {label[:60]} »" if label else "")


class RecorderSession:
    """Une session d'enregistrement : un contexte Chromium + un WebSocket vers l'app."""

    def __init__(self, session_key: str | None, video_dir: str | None = None):
        self.video_dir = video_dir
        self.backend_url: str | None = None
        self.first_page: Any = None
        self.id = secrets.token_hex(8)
        self.key = secrets.token_urlsafe(24)
        self.session_key = session_key
        self.context: Any = None
        self.page: Any = None
        self.cdp: Any = None
        self.ws: Any = None
        self.recorder: Recorder | None = None
        self.send_lock = asyncio.Lock()
        self.created = time.monotonic()
        self.viewport = dict(VIEWPORT)
        self.dialog: Any = None
        self.replay: Any = None  # FlowDef des steps à rejouer avant de laisser la main (ajout au milieu d'un flow)
        self.insecure_hosts: list[str] = []

    async def send(self, message: dict):
        if self.ws is None:
            return
        async with self.send_lock:
            try:
                await self.ws.send_json(message)
            except Exception:  # noqa: BLE001 - l'app s'est déconnectée
                self.ws = None

    async def start(self, browser: Any, url: str, state_path: str | None):
        kwargs: dict[str, Any] = {"viewport": VIEWPORT, "locale": "fr-FR"}
        if state_path:
            kwargs["storage_state"] = state_path
        if self.video_dir:
            kwargs["record_video_dir"] = self.video_dir
            kwargs["record_video_size"] = {"width": 1280, "height": 800}
        if self.insecure_hosts:
            kwargs["ignore_https_errors"] = True
        self.context = await browser.new_context(**kwargs)
        if self.insecure_hosts:
            from .browser import restrict_pages_to

            await restrict_pages_to(self.context, self.insecure_hosts)
        await self.context.add_init_script(PASSWORD_GUARD_JS)
        await self.context.add_init_script(OVERLAY_JS)
        self.context.on("page", lambda p: asyncio.create_task(self.switch_page(p)))
        page = await self.context.new_page()
        self.first_page = page
        self.recorder = Recorder(page, self.send)
        self.recorder.on_viewport = self.resize
        await self.attach_page(page)
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
        except Exception as exc:  # noqa: BLE001
            log.warning("Recorder: ouverture de %s impossible: %s", url, exc)

    async def attach_page(self, page: Any):
        self.page = page
        if self.recorder:
            self.recorder.page = page
        if page.viewport_size != self.viewport:
            try:
                await page.set_viewport_size(self.viewport)
            except Exception:  # noqa: BLE001
                pass
        page.on("framenavigated", lambda frame: asyncio.create_task(self.on_navigate(frame)))
        page.on("load", lambda _p: asyncio.create_task(self.on_load(page)))
        page.on("dialog", lambda d: asyncio.create_task(self.on_dialog(d)))
        page.on("close", lambda _p: asyncio.create_task(self.on_close(page)))
        page.on("filechooser", lambda fc: asyncio.create_task(self.on_file_chooser(fc)))
        self.cdp = await self.context.new_cdp_session(page)
        self.cdp.on("Page.screencastFrame", lambda params: asyncio.create_task(self.on_frame(params)))
        await self.start_screencast()

    async def prepare(self) -> bool:
        """Rejoue les steps d'avant (vraiment, sur le site) pour amener le navigateur à l'endroit du flow
        où l'utilisateur veut ajouter ou refaire un step. Il voit chaque step passer ; en cas d'échec, il a la main
        sur la page telle qu'elle est."""
        from .driver import PlaywrightDriver
        from .engine import Engine, RunContext

        flow = self.replay
        if flow is None:
            return True
        flow = flow.model_copy(deep=True)
        flow.settings.defaultDelayMs = min(flow.settings.defaultDelayMs, 250)
        flow.settings.screenshotOnError = False
        for st in flow.steps:
            if st.delayBeforeMs:
                st.delayBeforeMs = min(st.delayBeforeMs, 600)
        total = len(flow.steps)
        await self.send({"type": "prep", "state": "start", "total": total,
                         "steps": [{"id": st.id} for st in flow.steps]})
        result: dict[str, Any] = {}

        async def emit(event: dict):
            kind = event.get("type")
            if kind == "progress":
                await self.send({"type": "prep", "state": "step", "stepId": event.get("stepId"),
                                 "status": event.get("state"), "done": event.get("stepsDone")})
            elif kind == "log" and event.get("level") == "error":
                result["error"] = event.get("message")
            elif kind == "status":
                result["status"] = event.get("status")
                if event.get("error"):
                    result["error"] = event["error"]

        if self.recorder:
            self.recorder.record = False
        ctx = RunContext(run_id=0, flow=flow, driver=PlaywrightDriver(self.page), emit=emit)
        try:
            status = await Engine(ctx).run()
        except Exception as exc:  # noqa: BLE001
            status, result["error"] = "failed", str(exc).splitlines()[0]
        try:
            await self.page.evaluate("() => document.getElementById('__praxedo_run_box')?.remove()")
        except Exception:  # noqa: BLE001
            pass
        ok = status == "succeeded"
        await self.send({"type": "prep", "state": "done", "ok": ok, "error": None if ok else result.get("error"),
                         "url": self.page.url})
        if self.recorder:
            self.recorder.last_action = time.monotonic()
        self.replay = None
        return ok

    async def start_screencast(self):
        await self.cdp.send("Page.startScreencast", {
            "format": "jpeg", "quality": 80, "everyNthFrame": 1,
            "maxWidth": self.viewport["width"], "maxHeight": self.viewport["height"],
        })

    async def resize(self, width: int, height: int):
        """L'app a changé de taille : la page prend exactement la taille de l'écran de l'app (image nette, 1 pour 1)."""
        self.viewport = {"width": width, "height": height}
        try:
            await self.cdp.send("Page.stopScreencast")
            await self.start_screencast()
        except Exception:  # noqa: BLE001
            pass

    async def on_load(self, page: Any):
        if page != self.page:
            return
        if self.recorder:
            await self.recorder.apply_highlight()
        try:
            title = await page.title()
        except Exception:  # noqa: BLE001
            title = ""
        await self.send({"type": "title", "title": title, "url": page.url})

    async def on_dialog(self, dialog: Any):
        """alert / confirm / prompt : l'app les affiche et l'utilisateur répond, comme dans Chrome."""
        self.dialog = dialog
        await self.send({"type": "dialog", "kind": dialog.type, "message": dialog.message,
                         "default": dialog.default_value})
        for _ in range(1200):  # 2 minutes au plus
            if self.dialog is not dialog:
                return
            await asyncio.sleep(0.1)
        try:
            await dialog.dismiss()
        except Exception:  # noqa: BLE001
            pass
        self.dialog = None

    async def answer_dialog(self, accept: bool, text: str | None):
        dialog, self.dialog = self.dialog, None
        if dialog is None:
            return
        try:
            if accept:
                await dialog.accept(text) if dialog.type == "prompt" else await dialog.accept()
            else:
                await dialog.dismiss()
        except Exception:  # noqa: BLE001
            pass

    async def on_file_chooser(self, chooser: Any):
        """Le site ouvre la fenêtre « choisir un fichier » : le clic devient un step « Envoyer un fichier »,
        qui prendra au run le fichier du tour en cours ({{item.chemin}})."""
        r = self.recorder
        last = r.last_click if r else None
        if last and r and r.record:
            await self.send({"type": "stepUpdate", "id": last["id"], "step": {
                **last, "type": "upload", "value": "{{item.chemin}}",
                "label": last.get("label") or "Choisir un fichier"}})
        await self.send({"type": "info", "message": "Le site demande un fichier : au run, le flow donnera le fichier du tour "
                                                    "({{item.chemin}}). Rien n'est envoyé pendant l'enregistrement."})
        try:
            await chooser.set_files([])
        except Exception:  # noqa: BLE001
            pass

    async def on_close(self, page: Any):
        """Onglet fermé par le site : on revient sur l'onglet précédent."""
        if page != self.page or self.context is None:
            return
        others = [p for p in self.context.pages if p != page and not p.is_closed()]
        if others:
            await self.attach_page(others[-1])
            await self.send({"type": "url", "url": others[-1].url})

    async def switch_page(self, page: Any):
        if page == self.page:
            return
        await self.send({"type": "info", "message": "Le site a ouvert un nouvel onglet : l'enregistreur le suit."})
        try:
            await self.cdp.send("Page.stopScreencast")
        except Exception:  # noqa: BLE001
            pass
        await self.attach_page(page)

    async def on_frame(self, params: dict):
        meta = params.get("metadata") or {}
        await self.send({"type": "frame", "data": params["data"],
                         "width": int(meta.get("deviceWidth") or self.viewport["width"]),
                         "height": int(meta.get("deviceHeight") or self.viewport["height"])})
        try:
            await self.cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
        except Exception:  # noqa: BLE001 - page fermée
            pass

    async def on_navigate(self, frame: Any):
        if frame == self.page.main_frame:
            await self.send({"type": "url", "url": frame.url})

    async def screenshot(self) -> str | None:
        try:
            return base64.b64encode(await self.page.screenshot(type="jpeg", quality=60)).decode()
        except Exception:  # noqa: BLE001
            return None

    async def close(self, state_path: str | None) -> str | None:
        """Ferme la session. Renvoie le chemin de la vidéo de l'enregistrement (premier onglet), s'il y en a une."""
        try:
            if state_path:
                await self.context.storage_state(path=state_path)
        except Exception:  # noqa: BLE001
            pass
        video = getattr(self.first_page, "video", None) if self.video_dir else None
        try:
            await self.context.close()
        except Exception:  # noqa: BLE001
            pass
        if video:
            try:
                return await video.path()
            except Exception:  # noqa: BLE001
                return None
        return None
