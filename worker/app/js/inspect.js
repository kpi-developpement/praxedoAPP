// Décrit l'élément sous le point (x, y), ou l'élément qui a le focus (active = true).
// Le sélecteur final est choisi côté Python (même moteur que le HTML collé) ; pathSelector sert de secours.
({ x, y, active }) => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  let el = active ? document.activeElement : document.elementFromPoint(x, y);
  if (!el || el === document.body || el === document.documentElement) return null;
  if (!active) {
    const target = el.closest(
      "button, a[href], input, select, textarea, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=option], [onclick], [contenteditable=true]"
    );
    if (target) el = target;
  }
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const isPassword = tag === "input" && type === "password";
  const isTextField =
    (tag === "input" && ["", "text", "email", "password", "search", "tel", "number", "url", "date", "time", "datetime-local"].includes(type)) ||
    tag === "textarea" || el.isContentEditable;
  if (active && !isTextField) return null;

  const clone = el.cloneNode(false);
  clone.removeAttribute("style");
  const text = clean(el.innerText);
  if (text && text.length <= 80 && !["input", "select", "textarea"].includes(tag)) clone.textContent = text;
  const table = el.closest("table");
  const rect = el.getBoundingClientRect();
  return {
    html: clone.outerHTML.slice(0, 3000),
    tag,
    type,
    isPassword,
    isTextField,
    isSelect: tag === "select",
    isFrame: tag === "iframe" || tag === "frame",
    text: text.slice(0, 120),
    label: clean(
      (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute("aria-label") ||
      el.getAttribute("placeholder") || el.getAttribute("name") || ""
    ).slice(0, 60),
    value: isPassword ? "" : (el.value || "").slice(0, 500),
    options: tag === "select" ? [...el.options].slice(0, 200).map((o) => ({ value: o.value, label: clean(o.text) })) : null,
    pathSelector: __praxedoBestSelector(el),
    table: table ? { selector: __praxedoBestSelector(table), rows: table.rows.length } : null,
    box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  };
}
