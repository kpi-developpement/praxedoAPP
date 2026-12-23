"""Configuration du worker, lue depuis les variables d'environnement."""
import os
from dataclasses import dataclass, field
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Config:
    worker_token: str = field(default_factory=lambda: os.getenv("WORKER_TOKEN", "dev-token-change-me"))
    headless: bool = field(default_factory=lambda: _bool("HEADLESS", True))
    max_concurrent_runs: int = field(default_factory=lambda: int(os.getenv("MAX_CONCURRENT_RUNS", "2")))
    sessions_dir: Path = field(default_factory=lambda: Path(os.getenv("SESSIONS_DIR", "./data/sessions")))
    media_dir: Path = field(default_factory=lambda: Path(os.getenv("MEDIA_DIR", "./data/media")))
    browser_channel: str | None = field(default_factory=lambda: os.getenv("BROWSER_CHANNEL") or None)


config = Config()
