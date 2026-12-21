"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { api, csvUrl, screenshotUrl, streamUrl } from "@/lib/api";
import type { Run, RunLog } from "@/lib/types";

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const runId = Number(id);
  const [run, setRun] = useState<Run | null>(null);
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [output, setOutput] = useState<Run["output"]>();
  const [dataset, setDataset] = useState<string>("");
  const [follow, setFollow] = useState(true);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [live, setLive] = useState(false);
  const logBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.run(runId).then((r) => { setRun(r); setOutput(r.output); }).catch(() => undefined);
    const source = new EventSource(streamUrl(runId));
    source.onopen = () => setLive(true);
    source.addEventListener("log", (e) => {
      const entry = JSON.parse((e as MessageEvent).data) as RunLog;
      setLogs((prev) => (prev.some((l) => l.id === entry.id) ? prev : [...prev, entry]));
    });
    source.addEventListener("status", (e) => setRun(JSON.parse((e as MessageEvent).data) as Run));
    source.addEventListener("data", (e) => setOutput(JSON.parse((e as MessageEvent).data)));
    source.onerror = () => {
      // Le serveur ferme le flux quand le run est terminé.
      setLive(false);
      source.close();
      api.run(runId).then((r) => { setRun(r); setOutput(r.output); }).catch(() => undefined);
      api.logs(runId).then(setLogs).catch(() => undefined);
    };
    return () => source.close();
  }, [runId]);

  useEffect(() => {
    if (follow && logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [logs, follow]);

  const datasets = useMemo(() => output?.datasets ?? {}, [output]);
  const names = Object.keys(datasets);
  useEffect(() => {
    if (!dataset && names.length) setDataset(names[0]);
  }, [names, dataset]);

  const rows = datasets[dataset] ?? [];
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const visibleLogs = onlyProblems ? logs.filter((l) => l.level !== "info") : logs;
  const finished = run && ["SUCCEEDED", "FAILED", "STOPPED"].includes(run.status);

  return (
    <>
      <div className="page-head">
        <Link href="/runs">← Exécutions</Link>
        <h1>Run #{runId}</h1>
        {run && <span className={`badge ${run.status}`}>{run.status}</span>}
        {run && <Link href={`/flows/${run.flowId}`}>{run.flowName}</Link>}
        {live && !finished && <span className="small muted">en direct</span>}
        <span className="grow" />
        {run && !finished && <button className="danger" onClick={() => api.stopRun(runId).then(setRun)}>Arrêter</button>}
        {run && finished && (
          <button onClick={() => api.startRun(run.flowId, run.variables as Record<string, string>)
            .then((r) => { window.location.href = `/runs/${r.id}`; })}>Relancer</button>
        )}
      </div>

      {run?.error && <div className="card" style={{ marginBottom: 16, borderColor: "var(--err)" }}><strong>Erreur :</strong> {run.error}</div>}

      <div className="stack" style={{ gap: 20 }}>
        <div className="card flush">
          <div className="row" style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
            <h2 style={{ margin: 0 }}>Journal</h2>
            <span className="small muted">{run?.stepsDone ?? 0} step(s) exécuté(s)</span>
            <span className="spacer" />
            <label className="check"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Alertes et erreurs seulement</label>
            <label className="check"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Suivre</label>
          </div>
          <div className="logs" ref={logBox}>
            {visibleLogs.length === 0 && <div className="empty">En attente des premiers logs…</div>}
            {visibleLogs.map((l) => (
              <div key={l.id} className={`log ${l.level}`}>
                <span className="ts">{new Date(l.ts).toLocaleTimeString("fr-FR")}</span>
                <span className="lvl">{l.level}</span>
                <span className="msg">{l.message}</span>
                {l.screenshot ? (
                  <a href={screenshotUrl(runId, l.screenshot)} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={screenshotUrl(runId, l.screenshot)} alt="capture" />
                  </a>
                ) : <span />}
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Données extraites</h2>
            <span className="spacer" />
            {names.map((n) => (
              <button key={n} className={`sm ${n === dataset ? "primary" : ""}`} onClick={() => setDataset(n)}>
                {n} ({datasets[n].length})
              </button>
            ))}
            {dataset && rows.length > 0 && <a className="btn sm" href={csvUrl(runId, dataset)}>Télécharger CSV</a>}
          </div>
          {names.length === 0 ? <div className="empty">Aucune donnée extraite.</div> : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>#</th>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}><td className="muted">{i + 1}</td>{headers.map((h) => <td key={h}>{String(r[h] ?? "")}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {output?.variables && Object.keys(output.variables).length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary className="small muted">Variables en fin de run</summary>
              <pre className="mono small">{JSON.stringify(output.variables, null, 2)}</pre>
            </details>
          )}
        </div>
      </div>
    </>
  );
}
