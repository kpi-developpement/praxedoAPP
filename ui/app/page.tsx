"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useToast } from "@/components/useToast";
import { api } from "@/lib/api";
import { countSteps } from "@/lib/steps";
import type { Flow } from "@/lib/types";

export default function FlowsPage() {
  const router = useRouter();
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [name, setName] = useState("");
  const [worker, setWorker] = useState<"ok" | "down" | "?">("?");
  const toast = useToast();

  const load = () => api.flows().then(setFlows).catch((e) => toast.show(e.message, true));

  useEffect(() => {
    load();
    api.workerHealth().then(() => setWorker("ok")).catch(() => setWorker("down"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = async () => {
    try {
      const flow = await api.createFlow(name.trim() || "Nouveau flow", {
        startUrl: "",
        steps: [],
        errorRules: [],
        variables: {},
        settings: { defaultDelayMs: 500, stepTimeoutMs: 10000, screenshotOnError: true, notifyOnFailure: true },
      });
      router.push(`/flows/${flow.id}`);
    } catch (e) {
      toast.show((e as Error).message, true);
    }
  };

  const run = async (flow: Flow) => {
    try {
      const r = await api.startRun(flow.id);
      router.push(`/runs/${r.id}`);
    } catch (e) {
      toast.show((e as Error).message, true);
    }
  };

  const remove = async (flow: Flow) => {
    if (!confirm(`Supprimer le flow « ${flow.name} » ?`)) return;
    await api.deleteFlow(flow.id).catch((e) => toast.show(e.message, true));
    load();
  };

  const duplicate = async (flow: Flow) => {
    await api.duplicateFlow(flow.id).catch((e) => toast.show(e.message, true));
    load();
  };

  return (
    <>
      <div className="page-head">
        <h1>Flows</h1>
        <span className={`badge ${worker === "ok" ? "success" : worker === "down" ? "error" : ""}`}>
          worker {worker === "ok" ? "connecté" : worker === "down" ? "injoignable" : "…"}
        </span>
        <span className="grow" />
        <input placeholder="Nom du nouveau flow" value={name} onChange={(e) => setName(e.target.value)}
               onKeyDown={(e) => e.key === "Enter" && create()} style={{ width: 260 }} />
        <button className="primary" onClick={create}>Créer un flow</button>
      </div>

      <div className="card flush">
        {flows === null && <div className="empty">Chargement…</div>}
        {flows?.length === 0 && <div className="empty">Aucun flow. Créez-en un pour commencer.</div>}
        {flows && flows.length > 0 && (
          <table className="data">
            <thead>
              <tr><th>Nom</th><th>Page de départ</th><th>Steps</th><th>Règles d'erreur</th><th>Modifié</th><th /></tr>
            </thead>
            <tbody>
              {flows.map((f) => (
                <tr key={f.id}>
                  <td>
                    <Link href={`/flows/${f.id}`}><strong>{f.name}</strong></Link>
                    {f.description && <div className="small muted">{f.description}</div>}
                  </td>
                  <td className="mono">{f.definition.startUrl || "—"}</td>
                  <td>{countSteps(f.definition.steps || [])}</td>
                  <td>{f.definition.errorRules?.length ?? 0}</td>
                  <td className="small muted">{f.updatedAt ? new Date(f.updatedAt).toLocaleString("fr-FR") : ""}</td>
                  <td>
                    <div className="row end">
                      <button className="sm primary" onClick={() => run(f)}>Lancer</button>
                      <Link className="btn sm" href={`/flows/${f.id}`}>Modifier</Link>
                      <button className="sm" onClick={() => duplicate(f)}>Dupliquer</button>
                      <button className="sm danger" onClick={() => remove(f)}>Supprimer</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {toast.node}
    </>
  );
}
