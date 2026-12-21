"""Transforme un morceau de HTML collé depuis l'inspecteur (« Copier l'élément ») en sélecteur.

Exemple : <input type="text" name="identifier" id="input27" autocomplete="username">
  → input[name="identifier"]   (l'id « input27 » est généré, il change à chaque chargement)

Si on colle une div entière, on prend l'élément interactif qu'elle contient (s'il n'y en a qu'un),
sinon on renvoie la liste pour que l'utilisateur choisisse.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
TEST_ATTRS = ("data-testid", "data-test", "data-qa", "data-cy", "data-se", "data-test-id", "data-automation-id")
TEXT_INPUT_TYPES = {"", "text", "email", "password", "search", "tel", "number", "url", "date", "datetime-local", "time"}
CLICK_INPUT_TYPES = {"submit", "button", "reset", "image", "checkbox", "radio"}
CLICKABLE_ROLES = {"button", "link", "checkbox", "radio", "tab", "menuitem", "option", "switch"}


def looks_like_html(text: str | None) -> bool:
    return bool(text) and text.lstrip().startswith("<") and ">" in text


@dataclass
class Node:
    tag: str
    attrs: dict[str, str]
    parent: Node | None = None
    children: list[Node] = field(default_factory=list)
    text_parts: list[str] = field(default_factory=list)

    def text(self) -> str:
        parts = list(self.text_parts)
        for child in self.children:
            parts.append(child.text())
        return re.sub(r"\s+", " ", " ".join(parts)).strip()

    def walk(self):
        yield self
        for child in self.children:
            yield from child.walk()


class _Parser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.roots: list[Node] = []
        self.stack: list[Node] = []

    def handle_starttag(self, tag, attrs):
        node = Node(tag.lower(), {k.lower(): (v or "") for k, v in attrs},
                    parent=self.stack[-1] if self.stack else None)
        (self.stack[-1].children if self.stack else self.roots).append(node)
        if node.tag not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if self.stack and self.stack[-1].tag == tag.lower() and tag.lower() not in VOID_TAGS:
            self.stack.pop()

    def handle_endtag(self, tag):
        tag = tag.lower()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        if self.stack and data.strip():
            self.stack[-1].text_parts.append(data.strip())


def parse(html: str) -> list[Node]:
    parser = _Parser()
    parser.feed(html)
    parser.close()
    return parser.roots


def is_dynamic(value: str) -> bool:
    """Id ou classe générés automatiquement (input27, ember123, 3f2a9c1b..., css-1k2j3h)."""
    return bool(
        re.search(r"\d{2,}", value)
        or re.search(r"[a-f0-9]{8,}", value, re.I)
        or re.match(r"^(ember|react|ng-|:r|mui-|css-|sc-|jsx-)", value)
    )


def is_interactive(node: Node) -> bool:
    a = node.attrs
    if node.tag == "input":
        return a.get("type", "").lower() != "hidden"
    if node.tag in {"textarea", "select", "button"}:
        return True
    if node.tag == "a" and "href" in a:
        return True
    if a.get("role", "").lower() in CLICKABLE_ROLES:
        return True
    return "onclick" in a or a.get("contenteditable", "").lower() in {"", "true"} and "contenteditable" in a


def suggested_action(node: Node) -> str | None:
    """Type de step conseillé pour cet élément."""
    if node.tag == "input":
        t = node.attrs.get("type", "").lower()
        if t in CLICK_INPUT_TYPES:
            return "click"
        if t in TEXT_INPUT_TYPES:
            return "type"
        return "click"
    if node.tag == "textarea" or "contenteditable" in node.attrs:
        return "type"
    if node.tag == "select":
        return "select"
    if node.tag == "table":
        return "extractTable"
    if is_interactive(node):
        return "click"
    return None


def _q(value: str) -> str:
    """Valeur entre guillemets dans un sélecteur CSS."""
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _css_ident(value: str) -> str:
    return re.sub(r"([^a-zA-Z0-9_-])", r"\\\1", value)


def describe(node: Node) -> str:
    """Description courte en français : <input type="submit"> « Suivant »."""
    keep = [k for k in ("type", "name", "id") if node.attrs.get(k)]
    attrs = "".join(f' {k}="{node.attrs[k]}"' for k in keep)
    label = node.text() or node.attrs.get("value") or node.attrs.get("aria-label") or node.attrs.get("placeholder") or ""
    return f"<{node.tag}{attrs}>" + (f" « {label[:60]} »" if label else "")


def candidates(node: Node) -> list[tuple[str, str]]:
    """Sélecteurs possibles, du plus solide au plus fragile, avec la raison en français."""
    tag, a = node.tag, node.attrs
    out: list[tuple[str, str]] = []

    def add(selector: str, reason: str):
        if selector not in (s for s, _ in out):
            out.append((selector, reason))

    for attr in TEST_ATTRS:
        if a.get(attr):
            add(f"[{attr}={_q(a[attr])}]", f"attribut de test {attr}")
    if a.get("name"):
        add(f"{tag}[name={_q(a['name'])}]", "attribut name")
    if a.get("id") and not is_dynamic(a["id"]):
        add(f"#{_css_ident(a['id'])}", "id stable")
    if a.get("aria-label"):
        add(f"{tag}[aria-label={_q(a['aria-label'])}]", "aria-label")
    input_type = a.get("type", "").lower()
    if tag == "input" and input_type in {"submit", "button", "reset"} and a.get("value"):
        add(f"input[type={_q(input_type)}][value={_q(a['value'])}]", "bouton (type + texte)")
    if a.get("placeholder"):
        add(f"{tag}[placeholder={_q(a['placeholder'])}]", "placeholder")
    text = node.text()
    if tag in {"button", "a"} or a.get("role", "").lower() in CLICKABLE_ROLES:
        if text and len(text) <= 60:
            add(f"{tag}:has-text({_q(text)})", "texte visible")
    if tag == "a" and a.get("href") and len(a["href"]) <= 120 and not a["href"].startswith("javascript:"):
        add(f"a[href={_q(a['href'])}]", "lien (href)")
    if a.get("autocomplete") and a["autocomplete"].lower() not in {"on", "off"}:
        add(f"{tag}[autocomplete={_q(a['autocomplete'])}]", "autocomplete")
    if a.get("title"):
        add(f"{tag}[title={_q(a['title'])}]", "title")
    if tag == "input" and input_type and input_type not in {"text", "submit", "button"}:
        add(f"input[type={_q(input_type)}]", f"seul champ de type {input_type} (probable)")
    classes = [c for c in a.get("class", "").split() if not is_dynamic(c)]
    if classes:
        add(f"{tag}." + ".".join(_css_ident(c) for c in classes[:3]), "classes")
    if a.get("id") and is_dynamic(a["id"]):
        add(f"#{_css_ident(a['id'])}", "id (semble généré : peut changer à chaque chargement)")
    add(tag, "balise seule (fragile)")
    return out


@dataclass
class Conversion:
    ok: bool
    selector: str | None
    reason: str | None
    action: str | None
    description: str | None
    candidates: list[dict]
    options: list[dict]
    message: str


def _option(node: Node) -> dict:
    cands = candidates(node)
    return {
        "description": describe(node),
        "selector": cands[0][0],
        "reason": cands[0][1],
        "action": suggested_action(node),
        "candidates": [{"selector": s, "reason": r} for s, r in cands],
    }


def convert(html: str) -> Conversion:
    roots = [n for n in parse(html) if n.tag not in {"script", "style"}]
    if not roots:
        return Conversion(False, None, None, None, None, [], [], "Aucun élément HTML reconnu.")
    root = roots[0]
    if is_interactive(root):
        target = root
    else:
        inner = [n for r in roots for n in r.walk() if n is not r and is_interactive(n)]
        if len(inner) == 1:
            target = inner[0]
        elif len(inner) > 1:
            options = [_option(n) for n in inner[:30]]
            return Conversion(False, None, None, None, describe(root), [], options,
                              f"Ce bloc contient {len(inner)} éléments interactifs : choisissez lequel.")
        else:
            target = root
    cands = candidates(target)
    selector, reason = cands[0]
    return Conversion(
        ok=True,
        selector=selector,
        reason=reason,
        action=suggested_action(target),
        description=describe(target),
        candidates=[{"selector": s, "reason": r} for s, r in cands],
        options=[],
        message=f"{describe(target)} → {selector} ({reason})",
    )
