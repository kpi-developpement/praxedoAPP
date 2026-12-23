"use client";

import { CircleDot, Crosshair, Eye, Play, Plus } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import HeroDemo from "@/components/HeroDemo";
import { announceRun, followRun } from "@/components/RunDock";
import { useToast } from "@/components/useToast";
import { api } from "@/lib/api";
import { RUN_STATUS_LABEL, timeAgo } from "@/lib/labels";
import { isMine } from "@/lib/myRuns";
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

  // Les runs en cours lancés depuis CE navigateur se suivent depuis leur carte.
  useEffect(() => {
    const t = setInterval(() => api.runs().then(setRuns).catch(() => undefined), 5000);
    return () => clearInterval(t);
  }, []);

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

  const myLive = useMemo(() => {
    const map: Record<number, Run> = {};
    for (const r of runs) {
      if ((r.status === "RUNNING" || r.status === "QUEUED") && isMine(r.id) && !map[r.flowId]) map[r.flowId] = r;
    }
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
    if (flow.definition.fileInput) {
      router.push(`/flows/${flow.id}?launch=1`); // choisir d'abord le dossier et les fichiers
      return;
    }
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
      <section className="hero">
        <div className="hero-copy">
          <span className={`hero-kicker ${worker}`}>
            <span className="pulse" />Navigateur {worker === "ok" ? "prêt" : worker === "down" ? "injoignable" : "…"}
          </span>
          <h1>Faites-le une fois. <span className="grad">L&apos;app le refait pour vous.</span></h1>
          <p className="hero-sub">
            Ouvrez le site dans l&apos;app et travaillez comme d&apos;habitude : chaque clic devient un step, avec
            l&apos;image de l&apos;endroit exact. Ensuite le flow tourne tout seul, en arrière-plan, même si le site change un peu.
          </p>
          <div className="row hero-cta">
            <Link href="/recorder" className="btn primary lg"><CircleDot size={17} /> Enregistrer un flow</Link>
            <button className="lg" onClick={create}><Plus size={17} /> Créer un flow vide</button>
            <Link href="/tools" className="btn ghost lg"><Crosshair size={16} /> Trouver un sélecteur</Link>
          </div>
        </div>
        <HeroDemo />
      </section>

      <div className="section-head">
        <h2>Vos automatisations</h2>
        {flows && flows.length > 0 && <span className="small muted">{flows.length} flow(s)</span>}
      </div>
      {flows === null && <div className="empty">Chargement…</div>}
      {flows?.length === 0 && (
        <div className="empty-box">Aucun flow pour l'instant. Commencez par « Enregistrer un flow ».</div>
      )}
      <div className="flow-cards">
        {flows?.map((f, i) => {
          const last = lastRun[f.id];
          const live = myLive[f.id];
          return (
            <motion.div className={`flow-card${live ? " is-live" : ""}`} key={f.id} layout
                        initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i, 10) * 0.04 }}>
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Link href={`/flows/${f.id}`} className="flow-name">{f.name}</Link>
                  {f.definition.templateId && <span className="badge tpl-badge">Modèle prêt</span>}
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
                {live
                  ? <button className="sm primary live-btn" onClick={() => followRun(live)}><Eye size={13} /> Voir l'écran</button>
                  : <button className="sm primary" onClick={() => run(f)}><Play size={13} /> Lancer</button>}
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
