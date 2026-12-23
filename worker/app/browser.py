"""Gestion du navigateur Playwright (un Chromium partagé, un contexte isolé par run ou scan)."""
from __future__ import annotations

import asyncio
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator

from .config import config
from .reference import PASSWORD_GUARD_JS

log = logging.getLogger("praxedo.worker.browser")

_SAFE_KEY = re.compile(r"[^a-zA-Z0-9_-]")


class BrowserUnavailable(RuntimeError):
    """Chromium ne peut pas être lancé (pas installé, ou dépendances système manquantes)."""


class BrowserManager:
    def __init__(self):
        self._playwright: Any = None
        self._browser: Any = None
        self._lock = asyncio.Lock()

    async def browser(self):
        async with self._lock:
            if self._browser is None or not self._browser.is_connected():
                from playwright.async_api import async_playwright

                if self._playwright is None:
                    self._playwright = await async_playwright().start()
                try:
                    self._browser = await self._playwright.chromium.launch(
                        headless=config.headless, channel=config.browser_channel
                    )
                except Exception as exc:  # noqa: BLE001
                    first = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__
                    raise BrowserUnavailable(
                        f"{first} — installez Chromium avec « playwright install chromium »"
                    ) from exc
                log.info("Chromium lancé (headless=%s)", config.headless)
            return self._browser

    def session_path(self, key: str | None) -> Path | None:
        if not key:
            return None
        return config.sessions_dir / f"{_SAFE_KEY.sub('_', key)}.json"

    @asynccontextmanager
    async def page(self, session_key: str | None = None, use_session: bool = True,
                   save_session: bool = True, width: int = 1366, height: int = 768,
                   video_dir: str | None = None, insecure_hosts: list[str] | None = None) -> AsyncIterator[Any]:
        """Ouvre une page dans un nouveau contexte. La session (cookies, localStorage) est
        rechargée si demandée et sauvegardée à la fin, pour pouvoir scanner une page après connexion."""
        browser = await self.browser()
        state = self.session_path(session_key)
        kwargs: dict[str, Any] = {"viewport": {"width": width, "height": height}, "locale": "fr-FR"}
        if use_session and state and state.exists():
            kwargs["storage_state"] = str(state)
        if video_dir:
            kwargs["record_video_dir"] = video_dir
            kwargs["record_video_size"] = {"width": min(width, 1280), "height": min(height, 800)}
        if insecure_hosts:
            kwargs["ignore_https_errors"] = True
        context = await browser.new_context(**kwargs)
        if insecure_hosts:
            await restrict_pages_to(context, insecure_hosts)
        await context.add_init_script(PASSWORD_GUARD_JS)
        try:
            page = await context.new_page()
            yield page
            if save_session and state:
                state.parent.mkdir(parents=True, exist_ok=True)
                # Deux runs du même flow peuvent finir en même temps : on écrit à côté puis on remplace,
                # pour qu'aucun run ne lise une session à moitié écrite.
                tmp = state.with_suffix(f".{id(context)}.tmp")
                await context.storage_state(path=str(tmp))
                os.replace(tmp, state)
        finally:
            await context.close()

    async def close(self):
        if self._browser is not None:
            await self._browser.close()
        if self._playwright is not None:
            await self._playwright.stop()


def host_allowed(url: str, hosts: list[str]) -> bool:
    from urllib.parse import urlparse

    if not url.startswith(("http://", "https://")):
        return True  # about:blank, data:...
    host = (urlparse(url).hostname or "").lower()
    return any(host == h.lower().strip() or host.endswith("." + h.lower().strip()) for h in hosts if h.strip())


async def restrict_pages_to(context: Any, hosts: list[str]):
    """Certificat invalide accepté pour ce flow : seuls les sites listés peuvent être ouverts comme page.
    (Le navigateur ne sait pas accepter un certificat pour un seul site ; ainsi l'exception ne sert qu'à eux.)"""

    async def guard(route):
        req = route.request
        if req.is_navigation_request() and req.frame.parent_frame is None and not host_allowed(req.url, hosts):
            log.warning("Page bloquée (hors des sites autorisés de ce flow) : %s", req.url)
            await route.abort("blockedbyclient")
            return
        await route.continue_()

    await context.route("**/*", guard)
