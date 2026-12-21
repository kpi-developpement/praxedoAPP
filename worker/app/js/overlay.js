// Surligne l'élément sous la souris pendant l'enregistrement (visible dans l'image envoyée à l'app).
(() => {
  if (window.__praxedoOverlayInstalled) return;
  window.__praxedoOverlayInstalled = true;
  const install = () => {
    if (!document.body || document.getElementById("__praxedo_box")) return;
    const box = document.createElement("div");
    box.id = "__praxedo_box";
    box.style.cssText =
      "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #2457d6;background:rgba(36,87,214,.10);border-radius:3px;display:none";
    const tip = document.createElement("div");
    tip.id = "__praxedo_tip";
    tip.style.cssText =
      "position:fixed;pointer-events:none;z-index:2147483647;padding:2px 6px;background:#111827;color:#fff;font:11px/1.4 ui-monospace,monospace;border-radius:4px;display:none;max-width:420px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
    document.body.append(box, tip);
  };
  document.addEventListener(
    "mouseover",
    (e) => {
      install();
      const box = document.getElementById("__praxedo_box");
      const tip = document.getElementById("__praxedo_tip");
      if (!box || !tip || window.__praxedoHighlight === false) return;
      let el = e.target;
      const t = el.closest && el.closest("button, a[href], input, select, textarea, label, [role=button], [role=link], [onclick]");
      if (t) el = t;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: "block", left: r.x + "px", top: r.y + "px", width: r.width + "px", height: r.height + "px" });
      const txt = (el.innerText || el.value || el.getAttribute("placeholder") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim();
      tip.textContent = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (txt ? "  « " + txt.slice(0, 40) + " »" : "");
      Object.assign(tip.style, { display: "block", left: Math.max(0, r.x) + "px", top: Math.max(0, r.y - 20) + "px" });
    },
    true
  );
})();
