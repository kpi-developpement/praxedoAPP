"""Gestion du navigateur Playwright (un Chromium partagé, un contexte isolé par run ou scan)."""
from __future__ import annotations

import asyncio
import logging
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
                   video_dir: str | None = None) -> AsyncIterator[Any]:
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
        context = await browser.new_context(**kwargs)
        await context.add_init_script(PASSWORD_GUARD_JS)
        try:
            page = await context.new_page()
            yield page
            if save_session and state:
                state.parent.mkdir(parents=True, exist_ok=True)
                await context.storage_state(path=str(state))
        finally:
            await context.close()

    async def close(self):
        if self._browser is not None:
            await self._browser.close()
        if self._playwright is not None:
            await self._playwright.stop()
