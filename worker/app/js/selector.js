// Génère un sélecteur CSS court et unique pour un élément.
// Ordre : id stable > attributs de test/name/aria > classes stables > chemin avec :nth-of-type.
function __praxedoBestSelector(el) {
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/([^a-zA-Z0-9_-])/g, "\\$1"));
  const unique = (sel) => {
    try {
      const m = document.querySelectorAll(sel);
      return m.length === 1 && m[0] === el;
    } catch (e) {
      return false;
    }
  };
  const dynamic = (s) => /\d{4,}|[a-f0-9]{10,}|^(ember|react|ng-|:r)/.test(s);
  const tag = el.tagName.toLowerCase();

  if (el.id && !dynamic(el.id)) {
    const s = "#" + esc(el.id);
    if (unique(s)) return s;
  }
  for (const a of ["data-testid", "data-test", "data-qa", "data-cy", "name", "aria-label", "title", "placeholder", "for"]) {
    const v = el.getAttribute(a);
    if (v && v.length < 80) {
      const s = `${tag}[${a}="${v.replace(/"/g, '\\"')}"]`;
      if (unique(s)) return s;
    }
  }
  const classes = [...el.classList].filter((c) => !dynamic(c)).slice(0, 3);
  if (classes.length) {
    const s = tag + "." + classes.map(esc).join(".");
    if (unique(s)) return s;
  }
  const parts = [];
  let cur = el;
  while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
    if (cur !== el && cur.id && !dynamic(cur.id)) {
      parts.unshift("#" + esc(cur.id));
      const s = parts.join(" > ");
      if (unique(s)) return s;
      break;
    }
    let part = cur.tagName.toLowerCase();
    const parent = cur.parentElement;
    if (parent) {
      const same = [...parent.children].filter((c) => c.tagName === cur.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    const s = parts.join(" > ");
    if (unique(s)) return s;
    cur = parent;
  }
  return parts.join(" > ");
}
