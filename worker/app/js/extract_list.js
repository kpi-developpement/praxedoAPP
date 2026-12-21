// Lit une liste d'éléments répétés (cartes, lignes de div...) en objets.
// fields : { nom: spec } avec spec "" (texte de l'élément), "@attr", "sous-sélecteur" ou "sous-sélecteur@attr".
(elements, fields) => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const read = (el, spec) => {
    if (!el) return "";
    if (!spec || spec === ".") return clean(el.innerText);
    let sub = spec;
    let attr = null;
    const at = spec.lastIndexOf("@");
    if (at >= 0) {
      sub = spec.slice(0, at);
      attr = spec.slice(at + 1);
    }
    const target = sub ? el.querySelector(sub) : el;
    if (!target) return "";
    return attr ? target.getAttribute(attr) || "" : clean(target.innerText);
  };
  const entries = Object.entries(fields || { text: "" });
  return elements.map((el) => Object.fromEntries(entries.map(([name, spec]) => [name, read(el, spec)])));
}
