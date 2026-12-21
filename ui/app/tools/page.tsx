"use client";

import { useEffect, useState } from "react";

export default function ToolsPage() {
  const [href, setHref] = useState<string>("");
  useEffect(() => {
    fetch("/picker.js").then((r) => r.text()).then((code) => setHref("javascript:" + encodeURIComponent(code)));
  }, []);

  return (
    <>
      <div className="page-head"><h1>Outils</h1></div>
      <div className="stack" style={{ maxWidth: 820 }}>
        <div className="card">
          <h2>Bookmarklet « Sélecteur »</h2>
          <p>
            Pour trouver le sélecteur d'un élément sans ouvrir l'inspecteur, sur n'importe quel site, même quand vous
            êtes connecté :
          </p>
          <ol>
            <li>Affichez la barre de favoris (<span className="kbd">Ctrl</span>+<span className="kbd">Shift</span>+<span className="kbd">B</span>).</li>
            <li>
              Glissez ce bouton dans la barre :{" "}
              {href ? (
                // Un lien javascript: est le principe même d'un bookmarklet.
                <a className="btn primary" href={href} onClick={(e) => e.preventDefault()} draggable>
                  Sélecteur Praxedo
                </a>
              ) : <span className="muted">chargement…</span>}
            </li>
            <li>Sur le site à automatiser, cliquez sur le favori, survolez un élément puis cliquez : le sélecteur est copié.</li>
            <li><span className="kbd">Shift</span>+clic sélectionne le tableau qui contient l'élément. <span className="kbd">Échap</span> pour quitter.</li>
          </ol>
          <p className="help">
            Le sélecteur proposé est le même que celui du scanner : id stable, puis attributs (name, data-testid, aria-label),
            puis classes, puis chemin. Collez-le dans le champ « Sélecteur » d'un step et cliquez « Tester ».
          </p>
        </div>

        <div className="card">
          <h2>Écrire un sélecteur à la main</h2>
          <table className="data">
            <tbody>
              <tr><td className="mono">#numero</td><td>élément avec id="numero"</td></tr>
              <tr><td className="mono">input[name=&quot;client&quot;]</td><td>champ par son attribut name</td></tr>
              <tr><td className="mono">button:has-text(&quot;Valider&quot;)</td><td>bouton qui contient le texte</td></tr>
              <tr><td className="mono">text=Interventions</td><td>premier élément avec ce texte</td></tr>
              <tr><td className="mono">#liste tbody tr &gt;&gt; nth=2</td><td>3ᵉ ligne du tableau (commence à 0)</td></tr>
              <tr><td className="mono">{"{{loop.selector}}"}</td><td>élément courant dans une boucle « pour chaque élément »</td></tr>
              <tr><td className="mono">xpath=//td[2]</td><td>XPath</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
