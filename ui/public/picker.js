// Bookmarklet « Sélecteur » (Praxedo Automation).
// Surligne l'élément sous la souris, affiche le meilleur sélecteur, le copie au clic.
// Shift+clic = tableau parent. Échap = quitter.
// La fonction __praxedoBestSelector est une copie de worker/app/js/selector.js (gardez-les identiques).
(function () {
  if (window.__praxedoPicker) { window.__praxedoPicker.stop(); return; }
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
  var box = document.createElement("div");
  var tip = document.createElement("div");
  box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #2457d6;background:rgba(36,87,214,.12);border-radius:3px";
  tip.style.cssText = "position:fixed;z-index:2147483647;left:12px;bottom:12px;max-width:70vw;padding:10px 12px;background:#111827;color:#fff;font:12px/1.5 ui-monospace,monospace;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.3);white-space:pre-wrap;pointer-events:none";
  document.body.append(box, tip);

  function target(el, shift) {
    return (shift && el.closest("table")) || el;
  }
  function show(el, shift) {
    var t = target(el, shift);
    var r = t.getBoundingClientRect();
    box.style.left = r.left + "px";
    box.style.top = r.top + "px";
    box.style.width = r.width + "px";
    box.style.height = r.height + "px";
    var s = __praxedoBestSelector(t);
    var n = document.querySelectorAll(s).length;
    var text = (t.innerText || t.value || "").replace(/\s+/g, " ").trim().slice(0, 60);
    tip.textContent = s + "   (" + n + " élément" + (n > 1 ? "s" : "") + ")" + (text ? "   « " + text + " »" : "") +
      "\nClic = copier · Shift+clic = tableau parent · Échap = quitter";
    return s;
  }
  function move(e) {
    show(e.target, e.shiftKey);
  }
  function click(e) {
    e.preventDefault();
    e.stopPropagation();
    var s = show(e.target, e.shiftKey);
    var done = function () { tip.textContent = "Copié : " + s + "\nCollez-le dans le step. Échap pour quitter."; };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(s).then(done, function () { prompt("Sélecteur :", s); });
    } else {
      prompt("Sélecteur :", s);
    }
  }
  function key(e) {
    if (e.key === "Escape") stop();
  }
  function stop() {
    document.removeEventListener("mousemove", move, true);
    document.removeEventListener("click", click, true);
    document.removeEventListener("keydown", key, true);
    box.remove();
    tip.remove();
    delete window.__praxedoPicker;
  }
  document.addEventListener("mousemove", move, true);
  document.addEventListener("click", click, true);
  document.addEventListener("keydown", key, true);
  window.__praxedoPicker = { stop: stop };
})();
