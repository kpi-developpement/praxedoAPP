"""Faux navigateur qui imite le site de démo (login + tableau paginé + erreur serveur)."""
from __future__ import annotations

from app.driver import StepError

ROWS = [{"N°": f"INT-{1001 + i}", "Client": f"Client {i % 4}"} for i in range(23)]


class FakeDemoDriver:
    def __init__(self, flaky_times: int = 0, fail_clicks: dict[str, int] | None = None):
        self.page = "blank"
        self.banner = False
        self.flaky_left = flaky_times
        self.page_idx = 0
        self.values: dict[str, str] = {}
        self.calls: list[tuple] = []
        self.fail_clicks = dict(fail_clicks or {})
        self.reloads = 0
        self.url = ""

    # --- état de la page
    def _content_visible(self):
        return self.page == "interventions" and not self.banner

    def _exists(self, sel: str) -> bool:
        if self.page == "login":
            return sel in {"#username", "#password", "#login-btn"}
        if self._content_visible():
            if sel in {"#interventions", "#interventions tbody tr", "#prev", "#next", "#search"}:
                return True
            if sel == "#next:not([disabled])":
                return self.page_idx < 2
        return False

    # --- Driver
    async def goto(self, url, timeout):
        self.calls.append(("goto", url))
        self.url = url
        if "unreachable" in url:
            raise StepError("navigation", "net::ERR_NAME_NOT_RESOLVED")
        self.page = "login" if "login" in url else "interventions"

    async def click(self, selector, timeout):
        self.calls.append(("click", selector))
        if self.fail_clicks.get(selector, 0) > 0:
            self.fail_clicks[selector] -= 1
            raise StepError("not_found", f"waiting for locator('{selector}')")
        if not self._exists(selector):
            raise StepError("not_found", f"waiting for locator('{selector}')")
        if selector == "#login-btn":
            self.page = "interventions"
            if self.flaky_left > 0:
                self.flaky_left -= 1
                self.banner = True
        elif selector == "#next":
            if self.page_idx >= 2:
                raise StepError("timeout", "element is disabled")
            self.page_idx += 1

    async def fill(self, selector, text, timeout):
        self.calls.append(("fill", selector, text))
        if not self._exists(selector):
            raise StepError("not_found", f"waiting for locator('{selector}')")
        self.values[selector] = text

    async def select(self, selector, value, timeout):
        self.calls.append(("select", selector, value))

    async def press(self, selector, key, timeout):
        self.calls.append(("press", selector, key))

    async def hover(self, selector, timeout):
        self.calls.append(("hover", selector))

    async def scroll(self, selector, timeout):
        self.calls.append(("scroll", selector))

    async def wait_for(self, selector, state, timeout):
        self.calls.append(("wait_for", selector))
        if not self._exists(selector):
            raise StepError("not_found", f"waiting for locator('{selector}') to be visible")

    async def count(self, selector):
        if selector.startswith("#interventions tbody tr >> nth="):
            return 0
        if selector == "#interventions tbody tr" and self._content_visible():
            return len(ROWS[self.page_idx * 10:(self.page_idx + 1) * 10])
        return 1 if self._exists(selector) else 0

    async def is_visible(self, selector):
        return self._exists(selector) or (selector == "#error-banner" and self.banner)

    async def page_text(self):
        return "Erreur serveur, veuillez réessayer." if self.banner else f"Page {self.page}"

    async def current_url(self):
        return self.url

    async def reload(self, timeout):
        self.calls.append(("reload",))
        self.reloads += 1
        self.banner = self.flaky_left > 0 and self.page == "interventions"
        if self.banner:
            self.flaky_left -= 1

    async def read(self, selector, attribute, timeout):
        if selector == "#page-info":
            return f"Page {self.page_idx + 1} / 3"
        if not self._exists(selector):
            raise StepError("not_found", f"waiting for locator('{selector}')")
        return self.values.get(selector, "")

    async def evaluate(self, script, arg):
        return {"echo": arg}

    async def extract_table(self, selector, columns, timeout):
        if not self._exists(selector):
            raise StepError("not_found", f"waiting for locator('{selector}')")
        rows = ROWS[self.page_idx * 10:(self.page_idx + 1) * 10]
        if columns:
            rows = [{c: r.get(c, "") for c in columns} for r in rows]
        return [dict(r) for r in rows]

    async def extract_list(self, selector, fields, timeout):
        return [{"text": "a"}, {"text": "b"}]

    async def screenshot(self):
        return b"jpeg-bytes"
