"""Enregistreur en direct.

Le worker ouvre le site dans son Chromium et envoie l'image de la page à l'app (screencast).
L'app renvoie la souris et le clavier. Deux modes :
  - « pick » (sélection) : un clic ne clique pas, il décrit l'élément visé (l'app propose Cliquer, Saisir, Extraire...)
  - « navigate » (naviguer) : les actions sont faites sur la page ; si record=True, elles deviennent des steps.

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
        self.mode = "pick"
        self.record = False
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
                                  "label": field["label"] or "Mot de passe", "ref": field.get("ref")})
            await self.send({"type": "variable", "name": name})
            return
        try:
            value = await self.page.locator(field["selector"]).first.input_value(timeout=1000)
        except Exception:  # noqa: BLE001 - la page a changé
            return
        if value != field["initial"]:
            await self.emit_step({"type": "type", "selector": field["selector"], "value": value,
                                  "label": field["label"] or None, "ref": field.get("ref")})

    async def track_focus(self):
        info = await self.inspect(active=True)
        if info and info.get("isTextField"):
            self.focused = {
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
            if self.record:
                self.last_action = time.monotonic()
                await self.track_focus()
            return
        if kind == "move":
            await page.mouse.move(msg["x"], msg["y"])
            return
        if kind == "dblclick":
            await self.flush_field()
            await page.mouse.dblclick(msg["x"], msg["y"])
            await self.track_focus()
            return
        if kind == "wheel":
            await page.mouse.wheel(msg.get("dx", 0), msg.get("dy", 0))
            return
        if kind == "click":
            await self.click(msg["x"], msg["y"])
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

    async def click(self, x: float, y: float):
        if self.mode == "pick":
            info = await self.inspect(x, y)
            await self.send({"type": "picked", "element": info, "x": x, "y": y})
            return
        await self.flush_field()
        info = await self.inspect(x, y)
        if info and info.get("isSelect"):
            # La liste déroulante native n'apparaît pas dans l'image : l'app affiche les options.
            await self.send({"type": "selectOptions", "element": info, "x": x, "y": y})
            return
        if info and info.get("isFrame"):
            await self.send({"type": "info", "message": "Élément dans une iframe : non géré en v1, l'action n'est pas enregistrée."})
        elif self.record and info and not info.get("isTextField"):
            await self.emit_step({"type": "click", "selector": info["selector"],
                                  "label": (info.get("text") or info.get("label") or None), "ref": info.get("ref")})
        await self.page.mouse.click(x, y)
        await self.track_focus()

    async def key(self, key: str):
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
        self.context = await browser.new_context(**kwargs)
        await self.context.add_init_script(PASSWORD_GUARD_JS)
        await self.context.add_init_script(OVERLAY_JS)
        self.context.on("page", lambda p: asyncio.create_task(self.switch_page(p)))
        page = await self.context.new_page()
        self.first_page = page
        self.recorder = Recorder(page, self.send)
        await self.attach_page(page)
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=30_000)
        except Exception as exc:  # noqa: BLE001
            log.warning("Recorder: ouverture de %s impossible: %s", url, exc)

    async def attach_page(self, page: Any):
        self.page = page
        if self.recorder:
            self.recorder.page = page
        page.on("framenavigated", lambda frame: asyncio.create_task(self.on_navigate(frame)))
        self.cdp = await self.context.new_cdp_session(page)
        self.cdp.on("Page.screencastFrame", lambda params: asyncio.create_task(self.on_frame(params)))
        await self.cdp.send("Page.startScreencast", {
            "format": "jpeg", "quality": 70, "everyNthFrame": 1, "maxWidth": VIEWPORT["width"], "maxHeight": VIEWPORT["height"],
        })

    async def switch_page(self, page: Any):
        if page == self.page:
            return
        await self.send({"type": "info", "message": "La page a ouvert un nouvel onglet : l'enregistreur le suit. "
                                                    "Les onglets ne sont pas gérés dans les flows en v1."})
        try:
            await self.cdp.send("Page.stopScreencast")
        except Exception:  # noqa: BLE001
            pass
        await self.attach_page(page)

    async def on_frame(self, params: dict):
        await self.send({"type": "frame", "data": params["data"], "width": VIEWPORT["width"], "height": VIEWPORT["height"]})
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
