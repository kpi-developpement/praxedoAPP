"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import { newStep } from "@/lib/steps";
import type { ScanResult, SelectorTest, Step } from "@/lib/types";

interface Props {
  defaultUrl: string;
  sessionKey?: string;
  onAddStep: (step: Step) => void;
  /** Sélecteur à tester, envoyé par le bouton « Tester » d'un step. */
  selectorRequest?: { selector: string; nonce: number; apply?: (selector: string) => void };
}

/** Scanne une page (tableaux, champs, boutons) et ajoute des steps en un clic. */
export default function ScannerPanel({ defaultUrl, sessionKey, onAddStep, selectorRequest }: Props) {
  const [url, setUrl] = useState(defaultUrl);
  const [useSession, setUseSession] = useState(true);
  const [waitFor, setWaitFor] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [columns, setColumns] = useState<Record<number, string[]>>({});
  const [testSel, setTestSel] = useState("");
  const [testResult, setTestResult] = useState<SelectorTest | string | null>(null);
  const [applyTo, setApplyTo] = useState<((selector: string) => void) | undefined>();

  useEffect(() => setUrl((u) => u || defaultUrl), [defaultUrl]);

  const scan = async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await api.scan(url, useSession ? sessionKey : undefined, waitFor));
      setColumns({});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const test = async (selector: string, apply?: (selector: string) => void) => {
    setTestSel(selector);
    setApplyTo(() => apply);
    if (!url) {
      setTestResult("Mettez d'abord l'URL de la page à tester (en haut du scanner).");
      return;
    }
    setTestResult("Test en cours… (le worker ouvre la page)");
    try {
      setTestResult(await api.testSelector(url, selector, useSession ? sessionKey : undefined));
    } catch (e) {
      setTestResult(`Erreur : ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    if (selectorRequest?.selector) test(selectorRequest.selector, selectorRequest.apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectorRequest?.nonce]);

  const match = (...texts: string[]) => !filter || texts.some((t) => t?.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="stack">
      <h2 style={{ margin: 0 }}>Scanner une page</h2>
      <p className="help" style={{ margin: 0 }}>
        Le worker ouvre la page et liste ce qu'il trouve. Si la page demande une connexion, lancez d'abord le flow une
        fois (la session est gardée) puis scannez avec « session du flow ».
      </p>
      <input className="mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." />
      <div className="row">
        <input className="mono" style={{ flex: 1 }} placeholder="attendre un élément (optionnel)" value={waitFor}
               onChange={(e) => setWaitFor(e.target.value)} />
        <label className="check"><input type="checkbox" checked={useSession} onChange={(e) => setUseSession(e.target.checked)} /> session du flow</label>
      </div>
      <button className="primary" onClick={scan} disabled={loading || !url}>{loading ? "Scan en cours…" : "Scanner"}</button>
      {error && <div className="badge error" style={{ whiteSpace: "normal" }}>{error}</div>}

      <div className="card" style={{ padding: 10 }}>
        <h3>Tester un sélecteur</h3>
        <div className="row">
          <input className="mono" style={{ flex: 1 }} value={testSel} onChange={(e) => setTestSel(e.target.value)}
                 placeholder="#id, .classe, text=Valider" onKeyDown={(e) => e.key === "Enter" && test(testSel)} />
          <button className="sm" onClick={() => test(testSel)} disabled={!testSel || !url}>Tester</button>
        </div>
        {typeof testResult === "string" && <div className="small" style={{ marginTop: 6 }}>{testResult}</div>}
        {testResult && typeof testResult === "object" && (
          <div className="stack" style={{ gap: 4, marginTop: 6 }}>
            <span className={`badge ${testResult.count === 1 ? "success" : testResult.count === 0 ? "error" : "warn"}`}
                  style={{ whiteSpace: "normal", alignSelf: "flex-start" }}>
              {testResult.count} élément{testResult.count > 1 ? "s" : ""}
            </span>
            <span className="small">{testResult.explanation}</span>
            {testResult.samples.length > 1 && (
              <ul className="small mono" style={{ margin: 0, paddingLeft: 18 }}>
                {testResult.samples.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            )}
            {testResult.converted && testResult.candidates.length > 1 && (
              <table className="data small">
                <tbody>
                  {testResult.candidates.map((c) => (
                    <tr key={c.selector}>
                      <td className="mono">{c.selector}</td>
                      <td>{c.count === 1 ? "unique" : `${c.count} trouvé(s)`}</td>
                      <td>{applyTo && c.count ? <button className="sm" onClick={() => applyTo(c.selector)}>Utiliser</button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {applyTo && testResult.selector && testResult.selector !== testSel && (
              <div><button className="sm primary" onClick={() => applyTo(testResult.selector!)}>Mettre {testResult.selector} dans le step</button></div>
            )}
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="small muted"><strong>{result.title}</strong> · {result.url}</div>
          {result.frames > 0 && (
            <div className="badge warn" style={{ whiteSpace: "normal" }}>
              Cette page contient {result.frames} iframe(s) : leur contenu n'est pas scanné en v1.
            </div>
          )}
          {result.screenshot && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="scan-shot" alt="Aperçu" src={`data:image/jpeg;base64,${result.screenshot}`} />
          )}
          <input placeholder="Filtrer les résultats…" value={filter} onChange={(e) => setFilter(e.target.value)} />

          <section>
            <h3>Tableaux ({result.tables.length})</h3>
            {result.tables.filter((t) => match(t.selector, t.caption, ...t.headers)).map((t, i) => {
              const chosen = columns[i] ?? [];
              return (
                <div className="scan-item" key={i}>
                  <div className="row"><code>{t.selector}</code><span className="small muted">{t.rowCount} lignes</span></div>
                  <div className="chips">
                    {t.headers.map((h) => (
                      <span key={h} className={`chip ${chosen.includes(h) ? "on" : ""}`} title="Choisir les colonnes à extraire"
                            onClick={() => setColumns({ ...columns, [i]: chosen.includes(h) ? chosen.filter((c) => c !== h) : [...chosen, h] })}>
                        {h || "(vide)"}
                      </span>
                    ))}
                  </div>
                  {t.sample[0] && <div className="small muted mono">{t.sample[0].join(" | ")}</div>}
                  <div className="row">
                    <button className="sm" onClick={() => onAddStep(newStep("extractTable", {
                      selector: t.selector, dataset: "tableau", columns: chosen.length ? chosen : undefined, label: "Extraire tableau",
                    }))}>+ Extraire {chosen.length ? `${chosen.length} colonne(s)` : "tout"}</button>
                    <button className="sm" onClick={() => onAddStep(newStep("waitFor", { selector: t.selector }))}>+ Attendre</button>
                    <button className="sm" onClick={() => onAddStep(newStep("loop", {
                      mode: "elements", selector: `${t.selector} tbody tr`, label: "Pour chaque ligne",
                      steps: [newStep("click", { selector: "{{loop.selector}}" })],
                    }))}>+ Boucle sur les lignes</button>
                  </div>
                </div>
              );
            })}
          </section>

          <section>
            <h3>Champs ({result.inputs.length})</h3>
            {result.inputs.filter((f) => match(f.selector, f.label, f.name, f.placeholder)).map((f, i) => (
              <div className="scan-item" key={i}>
                <div className="row"><code>{f.selector}</code><span className="small muted">{f.tag}{f.type ? ` · ${f.type}` : ""}</span></div>
                {f.label && <div className="small">{f.label}</div>}
                <div className="row">
                  {f.tag === "select" ? (
                    <button className="sm" onClick={() => onAddStep(newStep("select", { selector: f.selector, value: f.options?.[1] ?? "", label: f.label || undefined }))}>+ Choisir</button>
                  ) : (
                    <button className="sm" onClick={() => onAddStep(newStep("type", { selector: f.selector, value: "", label: f.label || undefined }))}>+ Saisir</button>
                  )}
                  <button className="sm" onClick={() => onAddStep(newStep("extract", { selector: f.selector, attribute: "value", saveAs: f.name || "valeur" }))}>+ Lire</button>
                  <button className="sm ghost" onClick={() => test(f.selector)}>Tester</button>
                </div>
              </div>
            ))}
          </section>

          <section>
            <h3>Cliquables ({result.clickables.length})</h3>
            {result.clickables.filter((c) => match(c.selector, c.text, c.href)).map((c, i) => (
              <div className="scan-item" key={i}>
                <div className="row"><code>{c.selector}</code></div>
                {c.text && <div className="small">« {c.text} » <span className="muted">{c.tag}</span></div>}
                <div className="row">
                  <button className="sm" onClick={() => onAddStep(newStep("click", { selector: c.selector, label: c.text || undefined }))}>+ Cliquer</button>
                  {c.textSelector && c.textSelector !== c.selector && (
                    <button className="sm" title={c.textSelector}
                            onClick={() => onAddStep(newStep("click", { selector: c.textSelector!, label: c.text || undefined }))}>+ Cliquer (par texte)</button>
                  )}
                  <button className="sm ghost" onClick={() => test(c.selector)}>Tester</button>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
