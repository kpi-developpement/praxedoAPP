// Lit un <table> en liste d'objets { entête: valeur }.
(table, columns) => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  let headers = [...table.querySelectorAll("thead th, thead td")].map((c) => clean(c.innerText));
  let rows = [...table.querySelectorAll("tbody tr")];
  if (!rows.length) rows = [...table.querySelectorAll("tr")];
  if (!headers.length && rows.length) {
    headers = [...rows[0].children].map((c) => clean(c.innerText));
    rows = rows.slice(1);
  }
  const seen = {};
  headers = headers.map((h, i) => {
    let name = h || `col${i + 1}`;
    if (seen[name]) name = `${name}_${++seen[name]}`;
    else seen[name] = 1;
    return name;
  });
  let out = rows
    .map((r) => {
      const cells = [...r.children].filter((c) => c.tagName === "TD" || c.tagName === "TH");
      const o = {};
      headers.forEach((h, i) => {
        o[h] = cells[i] ? clean(cells[i].innerText) : "";
      });
      return o;
    })
    .filter((o) => Object.values(o).some((v) => v !== ""));
  if (columns && columns.length) {
    out = out.map((o) => Object.fromEntries(columns.map((c) => [c, o[c] ?? ""])));
  }
  return out;
}
