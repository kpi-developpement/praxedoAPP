"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, runLiveUrl, streamUrl } from "@/lib/api";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import { sentence } from "@/lib/steps";
import type { Run, Step } from "@/lib/types";

/** Événement envoyé par les boutons « Lancer » : le dock s'ouvre tout de suite sur ce run. */
export const RUN_STARTED = "praxedo:run-started";

export function announceRun(run: Run) {
  window.dispatchEvent(new CustomEvent(RUN_STARTED, { detail: run }));
}

function findStep(steps: Step[], id?: string | null): Step | undefined {
  if (!id) return undefined;
  for (const s of steps) {
    if (s.id === id) return s;
    const inner = findStep([...(s.steps ?? []), ...(s.then ?? []), ...(s.else ?? [])], id);
    if (inner) return inner;
  }
  return undefined;
}

/**
 * Panneau flottant : le run tourne en arrière-plan (sur le worker) et on voit son navigateur
 * et le step en cours ici, pendant qu'on continue à utiliser l'app.
 */
export default function RunDock() {
  const path = usePathname();
  const [run, setRun] = useState<Run | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [lastLine, setLastLine] = useState("");
  const [hasFrame, setHasFrame] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [others, setOthers] = useState(0);
  const frame = useRef<HTMLImageElement>(null);
  const runRef = useRef<Run | null>(null);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const finished = !!run && ["SUCCEEDED", "FAILED", "STOPPED"].includes(run.status);

  const open = useCallback((r: Run) => {
    setRun(r);
    setMinimized(false);
    setHasFrame(false);
    setCurrent(r.currentStepId ?? null);
    setLastLine("");
    api.flow(r.flowId).then((f) => setSteps(f.definition.steps ?? [])).catch(() => setSteps([]));
  }, []);

  // Ouverture immédiate quand on lance un flow depuis l'app
  useEffect(() => {
    const onStart = (e: Event) => open((e as CustomEvent<Run>).detail);
    window.addEventListener(RUN_STARTED, onStart);
    return () => window.removeEventListener(RUN_STARTED, onStart);
  }, [open]);

  // Runs lancés ailleurs (autre onglet, API) : on les retrouve toutes les 5 s
  useEffect(() => {
    const poll = () => api.runs().then((list) => {
      const active = list.filter((r) => r.status === "RUNNING" || r.status === "QUEUED");
      setOthers(active.length);
      if (!runRef.current && active.length && active[0].id !== dismissed) open(active[0]);
    }).catch(() => undefined);
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [open, dismissed]);

  // Avancement (SSE du backend) + image en direct (WebSocket du worker)
  useEffect(() => {
    if (!run) return;
    const source = new EventSource(streamUrl(run.id));
    source.addEventListener("status", (e) => setRun(JSON.parse((e as MessageEvent).data)));
    source.addEventListener("progress", (e) => {
      const p = JSON.parse((e as MessageEvent).data);
      if (p.state === "running" && p.stepId) setCurrent(p.stepId);
    });
    source.addEventListener("log", (e) => setLastLine(JSON.parse((e as MessageEvent).data).message));
    source.onerror = () => source.close();

    let socket: WebSocket | null = null;
    if (run.liveKey) {
      try {
        socket = new WebSocket(runLiveUrl(run.id, run.liveKey));
        socket.onmessage = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.type === "frame" && frame.current) {
            frame.current.src = `data:image/jpeg;base64,${msg.data}`;
            setHasFrame(true);
          }
        };
      } catch {
        /* pas de vue en direct : le reste du panneau marche */
      }
    }
    return () => {
      source.close();
      socket?.close();
    };
    // On se réabonne seulement quand on change de run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.id]);

  // Sur la page du run, la vue complète remplace le panneau.
  if (!run || path === `/runs/${run.id}` || path === "/recorder") return null;

  const step = findStep(steps, current);
  const close = () => {
    setDismissed(run.id);
    setRun(null);
  };

  if (minimized) {
    return (
      <button className={`dock-pill ${run.status}`} onClick={() => setMinimized(false)}>
        <span className="dock-dot" />
        {RUN_STATUS_LABEL[run.status]} · {run.flowName}
      </button>
    );
  }

  return (
    <div className={`dock ${run.status}`}>
      <div className="dock-head">
        <span className="dock-dot" />
        <strong className="ellipsis">{run.flowName}</strong>
        <span className={`badge ${run.paused && !finished ? "STOPPED" : run.status}`}>
          {run.paused && !finished ? "En pause" : RUN_STATUS_LABEL[run.status]}
        </span>
        <span className="spacer" />
        <button className="icon ghost" title="Réduire" onClick={() => setMinimized(true)}>–</button>
        <button className="icon ghost" title="Fermer le panneau (le run continue)" onClick={close}>×</button>
      </div>
      <div className="dock-screen">
        {!finished && (
          // eslint-disable-next-line @next/next/no-img-element
          <img ref={frame} alt="Navigateur du run" style={{ display: hasFrame ? "block" : "none" }} />
        )}
        {(!hasFrame || finished) && (
          <div className="dock-empty">
            {finished ? (run.status === "SUCCEEDED" ? "Terminé sans erreur." : run.error ?? "Run terminé.") : "Démarrage du navigateur…"}
          </div>
        )}
      </div>
      <div className="dock-body">
        <div className="small ellipsis"><span className="muted">Step :</span> {step ? sentence(step) : "—"}</div>
        <div className="small muted ellipsis mono">{lastLine}</div>
        <div className="row" style={{ marginTop: 8 }}>
          {!finished && (run.paused
            ? <button className="sm primary" onClick={() => api.resumeRun(run.id).then(() => setRun({ ...run, paused: false }))}>Reprendre</button>
            : <button className="sm" onClick={() => api.pauseRun(run.id).then(() => setRun({ ...run, paused: true }))}>Pause</button>)}
          {!finished && <button className="sm danger" onClick={() => api.stopRun(run.id).then(setRun)}>Arrêter</button>}
          <span className="spacer" />
          {others > 1 && <span className="small muted">{others} runs en cours</span>}
          <Link className="btn sm" href={`/runs/${run.id}`}>Tout voir</Link>
        </div>
      </div>
    </div>
  );
}
