"""Référence d'un élément, prise pendant l'enregistrement, pour que le rejeu tienne dans le temps.

Pour chaque step enregistré on garde :
  - candidates : les autres sélecteurs possibles (si le premier casse, on essaie les suivants) ;
  - fingerprint : l'« empreinte » de l'élément (balise, texte, label, name, placeholder, classes...) ;
  - shot : une petite capture de l'élément (pour que l'utilisateur voie ce qu'il a cliqué).

Au rejeu, si le sélecteur ne trouve plus rien (le site a changé un id, une classe...), le moteur cherche
l'élément qui ressemble le plus à l'empreinte et continue. Les mots de passe ne sont jamais visibles :
les champs mot de passe sont rendus illisibles dans les captures et les vidéos.
"""
from __future__ import annotations

import base64
import logging
from typing import Any

from .driver import SELECTOR_JS
from .htmlsel import parse

log = logging.getLogger("praxedo.worker.reference")

# Injecté dans chaque page (enregistreur et runs) : le texte des champs mot de passe est invisible,
# même dans les vidéos, même si le site propose un bouton « afficher le mot de passe ».
PASSWORD_GUARD_JS = """(() => {
  const css = 'input[type="password"], input[autocomplete="current-password"], input[autocomplete="new-password"]' +
    '{ color: transparent !important; text-shadow: none !important; -webkit-text-security: disc !important; }';
  // Le script tourne avant que la page existe : on ajoute le style dès qu'il y a un <head>,
  // et on le remet si la page le retire.
  const add = () => {
    const parent = document.head || document.documentElement;
    if (!parent || document.getElementById("__praxedo_pwd_guard")) return;
    const style = document.createElement("style");
    style.id = "__praxedo_pwd_guard";
    style.textContent = css;
    parent.appendChild(style);
  };
  add();
  document.addEventListener("DOMContentLoaded", add);
  new MutationObserver(add).observe(document, { childList: true, subtree: true });
})();"""

FINGERPRINT_ATTRS = ("id", "name", "placeholder", "aria-label", "title", "role", "type", "href", "value", "for")

MAX_SHOT_W = 520
MAX_SHOT_H = 260


def fingerprint(info: dict) -> dict:
    """Empreinte d'un élément à partir de ce que l'enregistreur a lu (inspect.js)."""
    nodes = parse(info.get("html", ""))
    attrs = nodes[0].attrs if nodes else {}
    fp: dict[str, Any] = {
        "tag": info.get("tag") or (nodes[0].tag if nodes else ""),
        "text": (info.get("text") or "")[:80],
        "label": (info.get("label") or "")[:80],
        "classes": [c for c in attrs.get("class", "").split() if c][:6],
    }
    for key in FINGERPRINT_ATTRS:
        value = attrs.get(key)
        if value and not (key == "value" and info.get("isPassword")):
            fp[key] = value[:120]
    return fp


async def element_shot(page: Any, box: dict | None) -> str | None:
    """Petite capture JPEG autour de l'élément (mots de passe masqués), en base64."""
    if not box or box.get("width", 0) <= 0 or box.get("height", 0) <= 0:
        return None
    pad = 16
    x = max(0, box["x"] - pad)
    y = max(0, box["y"] - pad)
    w = min(box["width"] + 2 * pad, MAX_SHOT_W)
    h = min(box["height"] + 2 * pad, MAX_SHOT_H)
    try:
        data = await page.screenshot(type="jpeg", quality=55, clip={"x": x, "y": y, "width": w, "height": h},
                                     mask=[page.locator('input[type="password"]')], timeout=2000)
        return base64.b64encode(data).decode("ascii")
    except Exception as exc:  # noqa: BLE001 - une capture ratée ne doit pas bloquer l'enregistrement
        log.debug("capture d'élément impossible: %s", exc)
        return None


def build_ref(info: dict, shot: str | None) -> dict:
    return {
        "candidates": [c["selector"] for c in info.get("candidates", []) if c.get("selector")][:8],
        "fingerprint": fingerprint(info),
        "shot": shot,
    }


# Recherche dans la page de l'élément qui ressemble le plus à l'empreinte. Renvoie un sélecteur unique, ou null.
FIND_BY_FINGERPRINT_JS = "(fp) => {\n" + SELECTOR_JS + """
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim().toLowerCase();
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const wanted = {
    text: clean(fp.text), label: clean(fp.label), name: clean(fp.name), placeholder: clean(fp.placeholder),
    aria: clean(fp["aria-label"]), id: fp.id || "", type: clean(fp.type), value: clean(fp.value), href: fp.href || "",
    classes: fp.classes || [], tag: (fp.tag || "").toLowerCase(),
  };
  const labelOf = (el) => {
    if (el.labels && el.labels[0]) return clean(el.labels[0].innerText);
    const l = el.closest("label");
    return l ? clean(l.innerText) : clean(el.getAttribute("aria-label") || el.getAttribute("placeholder") || "");
  };
  const pool = document.querySelectorAll(wanted.tag ? wanted.tag : "button, a, input, select, textarea, [role]");
  let best = null, bestScore = 0, second = 0;
  for (const el of pool) {
    if (!visible(el) || el.id === "__praxedo_run_box") continue;
    let s = 0;
    const text = clean(el.innerText || "");
    if (wanted.text) {
      if (text === wanted.text) s += 6;
      else if (text && (text.includes(wanted.text) || wanted.text.includes(text))) s += 3;
    }
    if (wanted.label && labelOf(el) === wanted.label) s += 5;
    if (wanted.name && clean(el.getAttribute("name")) === wanted.name) s += 4;
    if (wanted.placeholder && clean(el.getAttribute("placeholder")) === wanted.placeholder) s += 4;
    if (wanted.aria && clean(el.getAttribute("aria-label")) === wanted.aria) s += 4;
    if (wanted.id && el.id === wanted.id) s += 4;
    if (wanted.value && clean(el.value) === wanted.value && /^(submit|button|reset)$/.test(el.type || "")) s += 5;
    if (wanted.href && el.getAttribute("href") === wanted.href) s += 4;
    if (wanted.type && clean(el.getAttribute("type")) === wanted.type) s += 1;
    for (const c of wanted.classes) if (el.classList.contains(c)) s += 1;
    if (s > bestScore) { second = bestScore; bestScore = s; best = el; }
    else if (s > second) second = s;
  }
  // Il faut une vraie ressemblance, et un gagnant net (pas deux éléments à égalité).
  if (!best || bestScore < 5 || bestScore === second) return null;
  return { selector: __praxedoBestSelector(best), score: bestScore };
}"""
