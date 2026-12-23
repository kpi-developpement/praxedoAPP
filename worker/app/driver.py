"""Couche d'accès au navigateur.

Le moteur ne parle qu'à cette interface : en production c'est Playwright,
dans les tests c'est un faux navigateur. Chaque erreur est traduite en StepError(kind)
pour que les règles d'erreur puissent la reconnaître.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Protocol

JS_DIR = Path(__file__).parent / "js"
SELECTOR_JS = (JS_DIR / "selector.js").read_text(encoding="utf-8")
SCANNER_JS = (JS_DIR / "scanner.js").read_text(encoding="utf-8")
EXTRACT_TABLE_JS = (JS_DIR / "extract_table.js").read_text(encoding="utf-8")
EXTRACT_LIST_JS = (JS_DIR / "extract_list.js").read_text(encoding="utf-8")
HIGHLIGHT_JS = """(el) => {
  let box = document.getElementById("__praxedo_run_box");
  if (!box) {
    box = document.createElement("div");
    box.id = "__praxedo_run_box";
    box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:3px solid #f59e0b;" +
      "border-radius:4px;box-shadow:0 0 0 4px rgba(245,158,11,.25);transition:all .15s";
    document.body.appendChild(box);
  }
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { left: r.x - 3 + "px", top: r.y - 3 + "px", width: r.width + 6 + "px", height: r.height + 6 + "px" });
}"""


class StepError(Exception):
    """Erreur d'un step. kind: timeout | not_found | navigation | script | assertion | watch"""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind
        self.message = message


class Driver(Protocol):
    async def goto(self, url: str, timeout: int) -> None: ...
    async def click(self, selector: str, timeout: int) -> None: ...
    async def fill(self, selector: str, text: str, timeout: int) -> None: ...
    async def select(self, selector: str, value: str, timeout: int) -> None: ...
    async def press(self, selector: str | None, key: str, timeout: int) -> None: ...
    async def hover(self, selector: str, timeout: int) -> None: ...
    async def scroll(self, selector: str | None, timeout: int) -> None: ...
    async def wait_for(self, selector: str, state: str, timeout: int) -> None: ...
    async def count(self, selector: str) -> int: ...
    async def is_visible(self, selector: str) -> bool: ...
    async def page_text(self) -> str: ...
    async def current_url(self) -> str: ...
    async def reload(self, timeout: int) -> None: ...
    async def upload(self, selector: str, path: str, timeout: int) -> None: ...
    async def read(self, selector: str, attribute: str | None, timeout: int) -> str: ...
    async def evaluate(self, script: str, arg: Any) -> Any: ...
    async def extract_table(self, selector: str, columns: list[str] | None, timeout: int) -> list[dict]: ...
    async def extract_list(self, selector: str, fields: dict[str, str] | None, timeout: int) -> list[dict]: ...
    async def screenshot(self) -> bytes | None: ...


def _classify(exc: Exception) -> StepError:
    if isinstance(exc, StepError):
        return exc
    name = type(exc).__name__
    msg = str(exc).split("\n")[0][:500]
    full = str(exc)
    if "Timeout" in name:
        if "waiting for locator" in full or "waiting for selector" in full or "to be visible" in full:
            return StepError("not_found", msg)
        return StepError("timeout", msg)
    if "net::ERR" in full or "NS_ERROR" in full or "Navigation" in full:
        return StepError("navigation", msg)
    return StepError("script", msg)


class PlaywrightDriver:
    """Implémentation Playwright (page async)."""

    def __init__(self, page: Any):
        self.page = page

    def _loc(self, selector: str):
        return self.page.locator(selector).first

    async def _guard(self, coro):
        try:
            return await coro
        except Exception as exc:  # noqa: BLE001 - on traduit toutes les erreurs Playwright
            raise _classify(exc) from exc

    async def goto(self, url, timeout):
        await self._guard(self.page.goto(url, timeout=timeout, wait_until="domcontentloaded"))

    async def click(self, selector, timeout):
        await self._guard(self._loc(selector).click(timeout=timeout))

    async def fill(self, selector, text, timeout):
        await self._guard(self._loc(selector).fill(text, timeout=timeout))

    async def select(self, selector, value, timeout):
        loc = self._loc(selector)

        async def do():
            try:
                await loc.select_option(value=value, timeout=timeout)
            except Exception:  # noqa: BLE001 - on réessaie avec le texte visible de l'option
                await loc.select_option(label=value, timeout=timeout)

        await self._guard(do())

    async def press(self, selector, key, timeout):
        if selector:
            await self._guard(self._loc(selector).press(key, timeout=timeout))
        else:
            await self._guard(self.page.keyboard.press(key))

    async def hover(self, selector, timeout):
        await self._guard(self._loc(selector).hover(timeout=timeout))

    async def scroll(self, selector, timeout):
        if selector:
            await self._guard(self._loc(selector).scroll_into_view_if_needed(timeout=timeout))
        else:
            await self._guard(self.page.mouse.wheel(0, 800))

    async def wait_for(self, selector, state, timeout):
        await self._guard(self._loc(selector).wait_for(state=state, timeout=timeout))

    async def count(self, selector):
        try:
            return await self.page.locator(selector).count()
        except Exception:  # noqa: BLE001 - sélecteur invalide = 0 élément
            return 0

    async def is_visible(self, selector):
        try:
            return await self.page.locator(selector).first.is_visible()
        except Exception:  # noqa: BLE001
            return False

    async def page_text(self):
        try:
            return await self.page.locator("body").inner_text(timeout=2000)
        except Exception:  # noqa: BLE001
            return ""

    async def current_url(self):
        return self.page.url

    async def reload(self, timeout):
        await self._guard(self.page.reload(timeout=timeout, wait_until="domcontentloaded"))

    async def upload(self, selector, path, timeout):
        """Donne un fichier au site : directement à un <input type=file>, sinon en cliquant le bouton
        (ex : « Choisir un fichier ») qui ouvre la fenêtre de choix de fichier."""
        loc = self._loc(selector)

        async def do():
            is_input = await loc.evaluate("el => el.tagName === 'INPUT' && el.type === 'file'", timeout=timeout)
            if is_input:
                await loc.set_input_files(path, timeout=timeout)
                return
            async with self.page.expect_file_chooser(timeout=timeout) as chooser:
                await loc.click(timeout=timeout)
            await (await chooser.value).set_files(path, timeout=timeout)

        await self._guard(do())

    async def read(self, selector, attribute, timeout):
        loc = self._loc(selector)
        attr = (attribute or "text").strip()
        if attr == "text":
            return (await self._guard(loc.inner_text(timeout=timeout))).strip()
        if attr == "value":
            return await self._guard(loc.input_value(timeout=timeout))
        if attr == "html":
            return await self._guard(loc.inner_html(timeout=timeout))
        return (await self._guard(loc.get_attribute(attr, timeout=timeout))) or ""

    async def evaluate(self, script, arg):
        return await self._guard(self.page.evaluate(script, arg))

    async def extract_table(self, selector, columns, timeout):
        loc = self._loc(selector)
        await self._guard(loc.wait_for(state="attached", timeout=timeout))
        return await self._guard(loc.evaluate(EXTRACT_TABLE_JS, columns or []))

    async def extract_list(self, selector, fields, timeout):
        await self._guard(self.page.locator(selector).first.wait_for(state="attached", timeout=timeout))
        return await self._guard(self.page.locator(selector).evaluate_all(EXTRACT_LIST_JS, fields or {}))

    async def screenshot(self):
        try:
            return await self.page.screenshot(type="jpeg", quality=60)
        except Exception:  # noqa: BLE001
            return None

    async def settle(self, timeout: int):
        """Attend que la page ait fini de charger (réseau calme), sans échouer si ça n'arrive pas."""
        try:
            await self.page.wait_for_load_state("load", timeout=timeout)
            await self.page.wait_for_load_state("networkidle", timeout=min(timeout, 5000))
        except Exception:  # noqa: BLE001
            pass

    async def find_by_fingerprint(self, fingerprint: dict) -> str | None:
        from .reference import FIND_BY_FINGERPRINT_JS

        try:
            result = await self.page.evaluate(FIND_BY_FINGERPRINT_JS, fingerprint)
        except Exception:  # noqa: BLE001
            return None
        return result["selector"] if result else None

    async def highlight(self, selector: str):
        """Encadre l'élément visé (vue en direct). Sans effet si l'élément n'est pas encore là."""
        try:
            await self.page.locator(selector).first.evaluate(HIGHLIGHT_JS, timeout=400)
        except Exception:  # noqa: BLE001 - l'action attendra elle-même l'élément
            pass

    async def scan(self) -> dict:
        # Évalué via le protocole du navigateur : pas bloqué par la CSP du site.
        script = "(() => {\n" + SELECTOR_JS + "\nreturn (\n" + SCANNER_JS + "\n)();\n})()"
        return await self.page.evaluate(script)
