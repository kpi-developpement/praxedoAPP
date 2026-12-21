"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { api } from "@/lib/api";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import type { Run } from "@/lib/types";

function duration(r: Run): string {
  if (!r.startedAt) return "—";
  const end = r.finishedAt ? new Date(r.finishedAt).getTime() : Date.now();
  const s = Math.round((end - new Date(r.startedAt).getTime()) / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export default function RunsPage() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  useEffect(() => {
    const load = () => api.runs().then(setRuns).catch(() => setRuns([]));
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <div className="page-head"><h1>Exécutions</h1></div>
      <div className="card flush">
        {runs === null && <div className="empty">Chargement…</div>}
        {runs?.length === 0 && <div className="empty">Aucune exécution pour l'instant.</div>}
        {runs && runs.length > 0 && (
          <table className="data">
            <thead><tr><th>#</th><th>Flow</th><th>Statut</th><th>Steps</th><th>Lignes extraites</th><th>Durée</th><th>Lancé</th><th>Erreur</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/runs/${r.id}`}>#{r.id}</Link></td>
                  <td><Link href={`/flows/${r.flowId}`}>{r.flowName}</Link></td>
                  <td><span className={`badge ${r.status}`}>{RUN_STATUS_LABEL[r.status]}</span></td>
                  <td>{r.stepsDone}</td>
                  <td>{Object.values(r.output?.datasets ?? {}).reduce((n, rows) => n + rows.length, 0)}</td>
                  <td>{duration(r)}</td>
                  <td className="small">{r.createdAt ? new Date(r.createdAt).toLocaleString("fr-FR") : ""}</td>
                  <td className="small" style={{ maxWidth: 360 }}>{r.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
