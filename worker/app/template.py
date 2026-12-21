"""Remplacement des {{variables}} dans les valeurs des steps.

Exemples : {{user}}, {{item.Client}}, {{loop.number}}, {{datasets.interventions|count}}
Filtres : count, upper, lower, trim, json. Une variable inconnue est laissée telle quelle.
"""
from __future__ import annotations

import json
import re
from typing import Any

_PATTERN = re.compile(r"\{\{\s*([^{}|]+?)\s*(?:\|\s*(\w+)\s*)?\}\}")
_MISSING = object()


def resolve(path: str, scope: dict[str, Any]) -> Any:
    current: Any = scope
    for part in path.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        elif isinstance(current, (list, tuple)) and part.lstrip("-").isdigit() and -len(current) <= int(part) < len(current):
            current = current[int(part)]
        else:
            return _MISSING
    return current


def _apply_filter(value: Any, name: str | None) -> Any:
    if not name:
        return value
    if name in {"count", "len"}:
        return len(value) if hasattr(value, "__len__") else 0
    if name == "upper":
        return str(value).upper()
    if name == "lower":
        return str(value).lower()
    if name == "trim":
        return str(value).strip()
    if name == "json":
        return json.dumps(value, ensure_ascii=False)
    return value


def _to_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def render(text: str | None, scope: dict[str, Any]) -> str | None:
    if text is None or "{{" not in text:
        return text

    def replace(match: re.Match[str]) -> str:
        value = resolve(match.group(1), scope)
        if value is _MISSING:
            return match.group(0)
        return _to_text(_apply_filter(value, match.group(2)))

    return _PATTERN.sub(replace, text)


def unresolved(text: str | None) -> list[str]:
    """Liste des {{...}} qui n'ont pas pu être remplacés (pour prévenir l'utilisateur)."""
    if not text:
        return []
    return [m.group(0) for m in _PATTERN.finditer(text)]
