"""Envoi des événements d'un run au backend (logs, statut, données, notifications)."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

log = logging.getLogger("praxedo.worker.events")


class HttpEmitter:
    def __init__(self, callback_url: str | None, token: str):
        self.callback_url = callback_url
        self.client = httpx.AsyncClient(timeout=10, headers={"X-Worker-Token": token})

    async def __call__(self, event: dict[str, Any]) -> None:
        if not self.callback_url:
            log.info("event %s", event.get("message") or event.get("status") or event.get("type"))
            return
        for attempt in range(3):
            try:
                res = await self.client.post(self.callback_url, json=event)
                if res.status_code < 500:
                    if res.status_code >= 400:
                        log.warning("Backend a refusé l'événement (%s): %s", res.status_code, res.text[:200])
                    return
            except httpx.HTTPError as exc:
                log.warning("Envoi d'événement en échec (essai %s): %s", attempt + 1, exc)
            await asyncio.sleep(0.5 * (attempt + 1))

    async def close(self):
        await self.client.aclose()
