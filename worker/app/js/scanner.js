// Scanne la page : tableaux, champs de saisie, éléments cliquables. Renvoie un objet JSON.
() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const sel = (el) => __praxedoBestSelector(el);

  const tables = [...document.querySelectorAll("table")].filter(visible).slice(0, 30).map((t) => {
    let headers = [...t.querySelectorAll("thead th, thead td")].map((c) => clean(c.innerText));
    let rows = [...t.querySelectorAll("tbody tr")];
    if (!rows.length) rows = [...t.querySelectorAll("tr")];
    if (!headers.length && rows.length) {
      headers = [...rows[0].children].map((c) => clean(c.innerText));
      rows = rows.slice(1);
    }
    const sample = rows.slice(0, 3).map((r) => [...r.children].map((c) => clean(c.innerText).slice(0, 60)));
    const caption = clean((t.querySelector("caption") || {}).innerText || t.getAttribute("aria-label") || "");
    return { selector: sel(t), caption, headers, rowCount: rows.length, sample };
  });

  const labelOf = (el) => {
    if (el.id) {
      const l = document.querySelector(`label[for="${el.id.replace(/"/g, '\\"')}"]`);
      if (l) return clean(l.innerText);
    }
    const parentLabel = el.closest("label");
    if (parentLabel) return clean(parentLabel.innerText);
    return clean(el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || "");
  };

  const inputs = [...document.querySelectorAll("input, select, textarea, [contenteditable=true]")]
    .filter((el) => visible(el) && !["hidden", "submit", "button", "image", "reset"].includes(el.type))
    .slice(0, 100)
    .map((el) => ({
      selector: sel(el),
      tag: el.tagName.toLowerCase(),
      type: el.type || "",
      name: el.getAttribute("name") || "",
      label: labelOf(el),
      placeholder: el.getAttribute("placeholder") || "",
      options: el.tagName === "SELECT" ? [...el.options].slice(0, 30).map((o) => clean(o.text)) : undefined,
    }));

  const clickables = [...document.querySelectorAll(
    "button, a[href], input[type=submit], input[type=button], [role=button], [role=tab], [role=menuitem], [onclick]"
  )]
    .filter(visible)
    .slice(0, 150)
    .map((el) => {
      const text = clean(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || "");
      const tag = el.tagName.toLowerCase();
      return {
        selector: sel(el),
        textSelector: text && text.length <= 40 ? `${tag}:has-text("${text.replace(/"/g, '\\"')}")` : null,
        tag,
        text: text.slice(0, 80),
        href: el.getAttribute("href") || "",
      };
    });

  return {
    title: document.title,
    url: location.href,
    tables,
    inputs,
    clickables,
    frames: document.querySelectorAll("iframe, frame").length,
  };
}
