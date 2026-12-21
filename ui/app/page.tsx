"use client";

import { CircleDot, Crosshair, Play, Plus } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { announceRun } from "@/components/RunDock";
import { useToast } from "@/components/useToast";
import { api } from "@/lib/api";
import { RUN_STATUS_LABEL, timeAgo } from "@/lib/labels";
import { countSteps } from "@/lib/steps";
import type { Flow, Run } from "@/lib/types";

export default function FlowsPage() {
  const router = useRouter();
  const [flows, setFlows] = useState<Flow[] | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [worker, setWorker] = useState<"ok" | "down" | "?">("?");
  const toast = useToast();

  const load = () => {
    api.flows().then(setFlows).catch((e) => toast.show(e.message, true));
    api.runs().then(setRuns).catch(() => undefined);
  };

  useEffect(() => {
    load();
    api.workerHealth().then(() => setWorker("ok")).catch(() => setWorker("down"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastRun = useMemo(() => {
    const map: Record<number, Run> = {};
    for (const r of runs) if (!map[r.flowId]) map[r.flowId] = r;
    return map;
  }, [runs]);

  const create = async () => {
    try {
      const flow = await api.createFlow("Nouveau flow", {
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
      // Le run tourne en arrière-plan : le panneau en bas à droite montre le navigateur et le step en cours.
      announceRun(await api.startRun(flow.id));
      load();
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
        <div>
          <h1>Vos automatisations</h1>
          <div className="small muted">Un flow = les actions que vous faites d'habitude dans le navigateur, rejouées pour vous.</div>
        </div>
        <span className="grow" />
        <span className={`badge ${worker === "ok" ? "success" : worker === "down" ? "error" : ""}`}>
          Navigateur {worker === "ok" ? "prêt" : worker === "down" ? "injoignable" : "…"}
        </span>
      </div>

      <div className="start-cards">
        <Link href="/recorder" className="start-card primary">
          <span className="start-icon"><CircleDot size={18} /></span>
          <strong>Enregistrer un flow</strong>
          <span>Ouvrez le site dans l'app et faites vos actions : les steps se créent tout seuls.</span>
        </Link>
        <button className="start-card" onClick={create}>
          <span className="start-icon"><Plus size={18} /></span>
          <strong>Créer un flow vide</strong>
          <span>Ajoutez les steps vous-même, avec le scanner de page ou en collant un élément HTML.</span>
        </button>
        <Link href="/tools" className="start-card">
          <span className="start-icon"><Crosshair size={18} /></span>
          <strong>Trouver un sélecteur</strong>
          <span>Le bookmarklet copie le sélecteur de n'importe quel élément, sur le vrai site.</span>
        </Link>
      </div>

      <h2 style={{ marginTop: 28 }}>Flows</h2>
      {flows === null && <div className="empty">Chargement…</div>}
      {flows?.length === 0 && (
        <div className="empty-box">Aucun flow pour l'instant. Commencez par « Enregistrer un flow ».</div>
      )}
      <div className="flow-cards">
        {flows?.map((f, i) => {
          const last = lastRun[f.id];
          return (
            <motion.div className="flow-card" key={f.id} layout
                        initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i, 10) * 0.04 }}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Link href={`/flows/${f.id}`} className="flow-name">{f.name}</Link>
                  {f.description && <div className="small muted flow-desc">{f.description}</div>}
                </div>
                {last && (
                  <Link href={`/runs/${last.id}`} className={`badge ${last.status}`} title="Dernier run">
                    {RUN_STATUS_LABEL[last.status]}
                  </Link>
                )}
              </div>
              <div className="small muted mono ellipsis" style={{ margin: "8px 0" }}>{f.definition.startUrl || "Pas de page de départ"}</div>
              <div className="flow-facts small muted">
                <span>{countSteps(f.definition.steps || [])} step(s)</span>
                <span>{f.definition.errorRules?.length ?? 0} règle(s) d'erreur</span>
                {last && <span>dernier run {timeAgo(last.createdAt)}</span>}
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button className="sm primary" onClick={() => run(f)}><Play size={13} /> Lancer</button>
                <Link className="btn sm" href={`/flows/${f.id}`}>Modifier</Link>
                <span className="spacer" />
                <button className="sm ghost" onClick={() => duplicate(f)}>Dupliquer</button>
                <button className="sm ghost danger" onClick={() => remove(f)}>Supprimer</button>
              </div>
            </motion.div>
          );
        })}
      </div>
      {toast.node}
    </>
  );
}
