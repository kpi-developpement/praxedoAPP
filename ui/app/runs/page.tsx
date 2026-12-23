"use client";

import { Eye } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { followRun } from "@/components/RunDock";
import { api } from "@/lib/api";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import { isMine, myRuns } from "@/lib/myRuns";
import type { Run } from "@/lib/types";

function duration(r: Run): string {
  if (!r.startedAt) return "—";
  const end = r.finishedAt ? new Date(r.finishedAt).getTime() : Date.now();
  const s = Math.round((end - new Date(r.startedAt).getTime()) / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export default function RunsPage() {
  const [runs, setRuns] = useState<Run[] | null>(null);
  // Par défaut on montre les runs lancés depuis ce navigateur ; « Tous » montre aussi ceux des autres PC.
  const [onlyMine, setOnlyMine] = useState(false);
  useEffect(() => setOnlyMine(myRuns().length > 0), []);
  const shown = runs?.filter((r) => !onlyMine || isMine(r.id)) ?? null;
  useEffect(() => {
    const load = () => api.runs().then(setRuns).catch(() => setRuns([]));
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <div className="page-head">
        <h1>Exécutions</h1>
        <span className="spacer" />
        <div className="seg">
          <button className={onlyMine ? "on" : ""} onClick={() => setOnlyMine(true)}>Depuis ce PC</button>
          <button className={onlyMine ? "" : "on"} onClick={() => setOnlyMine(false)}>Tous</button>
        </div>
      </div>
      <div className="card flush">
        {runs === null && <div className="empty">Chargement…</div>}
        {shown?.length === 0 && <div className="empty">{onlyMine ? "Aucun run lancé depuis ce PC." : "Aucune exécution pour l'instant."}</div>}
        {shown && shown.length > 0 && (
          <table className="data">
            <thead><tr><th>#</th><th>Flow</th><th>Statut</th><th>Steps</th><th>Lignes extraites</th><th>Durée</th><th>Lancé</th><th>Erreur</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/runs/${r.id}`}>#{r.id}</Link></td>
                  <td><Link href={`/flows/${r.flowId}`}>{r.flowName}</Link></td>
                  <td>
                    <span className={`badge ${r.status}`}>{RUN_STATUS_LABEL[r.status]}</span>
                    {(r.status === "RUNNING" || r.status === "QUEUED") && isMine(r.id) && (
                      <button className="sm ghost" style={{ marginLeft: 6 }} onClick={() => followRun(r)}><Eye size={12} /> Voir l&apos;écran</button>
                    )}
                  </td>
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
