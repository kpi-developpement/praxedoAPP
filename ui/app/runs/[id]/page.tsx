"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import RunSteps, { type StepStatus } from "@/components/RunSteps";
import { useToast } from "@/components/useToast";
import { api, csvUrl, runLiveUrl, runVideoUrl, screenshotUrl, streamUrl } from "@/lib/api";
import { applyHeals, sentence } from "@/lib/steps";
import { successMessageFrom } from "@/lib/variables";
import type { Flow, Run, RunLog, Step } from "@/lib/types";

const STATUS_LABEL: Record<Run["status"], string> = {
  QUEUED: "En attente",
  RUNNING: "En cours",
  SUCCEEDED: "Réussi",
  FAILED: "Échec",
  STOPPED: "Arrêté",
};

type LiveStatus = StepStatus & { live?: boolean };

function findStep(steps: Step[], id?: string | null): Step | undefined {
  if (!id) return undefined;
  for (const s of steps) {
    if (s.id === id) return s;
    const inner = findStep([...(s.steps ?? []), ...(s.then ?? []), ...(s.else ?? [])], id);
    if (inner) return inner;
  }
  return undefined;
}

function duration(run: Run | null): string {
  if (!run?.startedAt) return "—";
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
  const s = Math.max(0, Math.round((end - new Date(run.startedAt).getTime()) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** État des steps reconstruit depuis le journal (page ouverte en cours de route ou après la fin). */
function statusFromLogs(logs: RunLog[]): Record<string, LiveStatus> {
  const out: Record<string, LiveStatus> = {};
  for (const l of logs) {
    if (!l.stepId) continue;
    const cur = out[l.stepId] ?? { state: "running", count: 0 };
    if (l.level === "error") out[l.stepId] = { ...cur, state: "failed" };
    else if (l.message.startsWith("✓")) out[l.stepId] = { state: "done", count: cur.count + 1 };
    else if (l.message.startsWith("Step ignoré")) out[l.stepId] = { ...cur, state: "skipped" };
  }
  return out;
}

/** Garde les états reçus en direct (plus récents que ceux reconstruits depuis le journal). */
function liveOnly(st: Record<string, LiveStatus>): Record<string, LiveStatus> {
  return Object.fromEntries(Object.entries(st).filter(([, v]) => v.live));
}

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const runId = Number(id);
  const router = useRouter();
  const toast = useToast();
  const [run, setRun] = useState<Run | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [output, setOutput] = useState<Run["output"]>();
  const [status, setStatus] = useState<Record<string, LiveStatus>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [tab, setTab] = useState<"log" | "data">("log");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [dataset, setDataset] = useState("");
  const [videoTry, setVideoTry] = useState(0);
  const [videoOk, setVideoOk] = useState<boolean | null>(null);
  const [healsApplied, setHealsApplied] = useState(false);
  const frameRef = useRef<HTMLImageElement>(null);
  const logBox = useRef<HTMLDivElement>(null);

  const finished = !!run && ["SUCCEEDED", "FAILED", "STOPPED"].includes(run.status);

  // Run + flux SSE du backend : journal, statut, avancement des steps, données
  useEffect(() => {
    api.run(runId).then((r) => {
      setRun(r);
      setOutput(r.output);
      setCurrent(r.currentStepId ?? null);
      setPaused(!!r.paused);
      api.flow(r.flowId).then(setFlow).catch(() => undefined);
    }).catch((e) => toast.show(e.message, true));

    const source = new EventSource(streamUrl(runId));
    source.addEventListener("log", (e) => {
      const entry = JSON.parse((e as MessageEvent).data) as RunLog;
      setLogs((prev) => {
        if (prev.some((l) => l.id === entry.id)) return prev;
        const next = [...prev, entry];
        setStatus((st) => ({ ...statusFromLogs(next), ...liveOnly(st) }));
        return next;
      });
    });
    source.addEventListener("status", (e) => {
      const r = JSON.parse((e as MessageEvent).data) as Run;
      setRun(r);
      setPaused(!!r.paused);
    });
    source.addEventListener("data", (e) => setOutput(JSON.parse((e as MessageEvent).data)));
    source.addEventListener("progress", (e) => {
      const p = JSON.parse((e as MessageEvent).data) as { stepId?: string; state: string; ms?: number };
      if (p.state === "paused") setPaused(true);
      if (p.state === "resumed") setPaused(false);
      if (!p.stepId) return;
      const stepId = p.stepId;
      if (p.state === "running") setCurrent(stepId);
      setStatus((st) => {
        const cur = st[stepId] ?? { state: "running", count: 0 };
        if (p.state === "running") return { ...st, [stepId]: { ...cur, state: "running", live: true } };
        if (p.state === "done") return { ...st, [stepId]: { state: "done", ms: p.ms, count: cur.count + 1, live: true } };
        return { ...st, [stepId]: { ...cur, state: p.state as StepStatus["state"], live: true } };
      });
    });
    source.onerror = () => {
      source.close();
      api.run(runId).then((r) => { setRun(r); setOutput(r.output); }).catch(() => undefined);
      api.logs(runId).then((l) => { setLogs(l); setStatus(statusFromLogs(l)); }).catch(() => undefined);
    };
    return () => source.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  // Image en direct de la page (WebSocket du worker), pendant l'exécution seulement
  useEffect(() => {
    if (!run?.liveKey || finished) return;
    let socket: WebSocket | null = null;
    try {
      socket = new WebSocket(runLiveUrl(runId, run.liveKey));
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "frame" && frameRef.current) {
          frameRef.current.src = `data:image/jpeg;base64,${msg.data}`;
          setHasFrame(true);
        }
      };
    } catch {
      /* vue en direct indisponible : le reste de la page marche */
    }
    return () => socket?.close();
  }, [runId, run?.liveKey, finished]);

  useEffect(() => {
    if (tab === "log" && logBox.current) logBox.current.scrollTop = logBox.current.scrollHeight;
  }, [logs, tab]);

  const steps = useMemo(() => flow?.definition.steps ?? [], [flow]);
  const failedStep = useMemo(() => {
    const failedId = Object.entries(status).find(([, s]) => s.state === "failed")?.[0];
    return findStep(steps, failedId);
  }, [status, steps]);
  const currentStep = findStep(steps, current);
  const lastShot = [...logs].reverse().find((l) => l.screenshot);
  const heals = output?.heals ?? [];
  const items = output?.items ?? [];
  const itemCount = (st: string) => items.filter((i) => i.status === st).length;
  const datasets = output?.datasets ?? {};
  const names = Object.keys(datasets);
  const activeDataset = dataset || names[0];
  const rows = datasets[activeDataset] ?? [];
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  // Capture de chaque fichier en échec / à vérifier : prise avant l'actualisation, entre son repère « ▶ » et le suivant.
  const itemShots = useMemo(() => {
    const map: Record<string, string> = {};
    let currentItem: string | null = null;
    for (const l of logs) {
      const m = /^▶ (?:Fichier|Élément) [\d/]+ : (.*)$/.exec(l.message);
      if (m) { currentItem = m[1]; continue; }
      if (currentItem && l.screenshot) map[currentItem] = l.screenshot;
    }
    return map;
  }, [logs]);
  const notOk = items.filter((i) => i.status !== "ok");
  const reportName = names.find((n) => (datasets[n][0] && "Résultat" in datasets[n][0])) ?? null;
  const currentSuccess = String(flow?.definition.variables?.messageSucces ?? "");
  const suggestion = useMemo(() => {
    if (currentSuccess.trim()) return "";
    const it = items.find((i) => i.status === "ok" && i.siteMessage);
    return it ? successMessageFrom(it.siteMessage!, it.nom) : "";
  }, [items, currentSuccess]);
  const useSuggestion = () => {
    if (!flow || !suggestion) return;
    const def = { ...flow.definition, variables: { ...(flow.definition.variables ?? {}), messageSucces: `text=${suggestion}` } };
    act(() => api.saveFlow({ ...flow, definition: def }).then((f) => { setFlow(f); toast.show("Message de réussite enregistré dans le flow"); }));
  };
  const visibleLogs = onlyProblems ? logs.filter((l) => l.level !== "info") : logs;
  const totalRows = names.reduce((n, k) => n + datasets[k].length, 0);
  const statusClass = paused && !finished ? "STOPPED" : run?.status;
  const statusText = paused && !finished ? "En pause" : run ? STATUS_LABEL[run.status] : "…";

  const act = (fn: () => Promise<unknown>) => fn().catch((e) => toast.show((e as Error).message, true));

  return (
    <>
      <div className="page-head">
        <Link href="/runs">← Exécutions</Link>
        <h1>Run #{runId}</h1>
        {run && <span className={`badge ${statusClass}`}>{statusText}</span>}
        {run && <Link href={`/flows/${run.flowId}`}>{run.flowName}</Link>}
        <span className="grow" />
        {run && !finished && (paused
          ? <button className="primary" onClick={() => act(() => api.resumeRun(runId).then(() => setPaused(false)))}>Reprendre</button>
          : <button onClick={() => act(() => api.pauseRun(runId).then(() => setPaused(true)))}>Pause</button>)}
        {run && !finished && <button className="danger" onClick={() => act(() => api.stopRun(runId).then(setRun))}>Arrêter</button>}
        {run && finished && (
          flow?.definition.fileInput
            // flow avec fichiers : on rechoisit les fichiers (ceux déjà envoyés seront signalés)
            ? <button className={notOk.length ? "" : "primary"} onClick={() => router.push(`/flows/${run.flowId}?launch=1`)}>Relancer</button>
            : <button className="primary" onClick={() => act(() => api.startRun(run.flowId, run.variables as Record<string, string>)
                .then((r) => router.push(`/runs/${r.id}`)))}>Relancer</button>
        )}
      </div>

      {finished && run && (
        <div className={`summary ${run.status}`}>
          <div className="summary-main">
            <div className="summary-title">
              {run.status === "SUCCEEDED" && "Le flow s'est terminé sans erreur."}
              {run.status === "FAILED" && (failedStep ? `Échec au step « ${sentence(failedStep)} ».` : "Le flow a échoué.")}
              {run.status === "STOPPED" && "Le run a été arrêté."}
            </div>
            {run.error && <div className="small">{run.error}</div>}
            <div className="summary-facts">
              <span><strong>{run.stepsDone}</strong> step(s) exécuté(s)</span>
              <span>Durée <strong>{duration(run)}</strong></span>
              <span><strong>{totalRows}</strong> ligne(s) extraite(s)</span>
            </div>
            <div className="row">
              {names.map((n) => <a key={n} className="btn sm" href={csvUrl(runId, n)}>CSV {n} ({datasets[n].length})</a>)}
              {run.status === "FAILED" && <Link className="btn sm" href={`/flows/${run.flowId}`}>Corriger le flow</Link>}
            </div>
            {items.length > 0 && (
              <div className="items-box">
                <div className="small">
                  <strong>{itemCount("ok")} réussi(s)</strong> · <strong>{itemCount("unconfirmed")} à vérifier</strong> ·{" "}
                  <strong>{itemCount("failed")} en échec</strong> sur {items.length}
                </div>
                <div className="row" style={{ margin: "8px 0" }}>
                  {notOk.length > 0 && flow?.definition.fileInput && (
                    <button className="sm primary" onClick={() => router.push(`/flows/${run.flowId}?launch=1&retry=${runId}`)}>
                      Relancer les {notOk.length} fichier(s) non passés
                    </button>
                  )}
                  {reportName && <a className="btn sm" href={csvUrl(runId, reportName)}>Exporter le rapport (Excel / CSV)</a>}
                </div>
                {suggestion && (
                  <div className="suggest-box small">
                    Après un fichier réussi, le site a affiché « <strong>{suggestion}</strong> ».
                    Le garder comme message de réussite ? Les prochains runs vérifieront ce message pour chaque fichier.
                    <button className="sm" style={{ marginLeft: 8 }} onClick={useSuggestion}>Utiliser ce message</button>
                  </div>
                )}
                <table className="items-table">
                  <thead><tr><th /><th>Fichier</th><th>Résultat</th><th>Capture</th></tr></thead>
                  <tbody>
                    {items.map((it, i) => (
                      <tr key={i} className={it.status}>
                        <td className="item-state">{it.status === "ok" ? "✓" : it.status === "failed" ? "✗" : "?"}</td>
                        <td>{it.element}</td>
                        <td className="small">
                          <div>{it.status === "ok" ? "Passé" : it.status === "failed" ? "Pas passé" : "À vérifier sur le site"}</div>
                          <div className="muted">{it.detail}</div>
                        </td>
                        <td>
                          {itemShots[it.element] && (
                            <a href={screenshotUrl(runId, itemShots[it.element])} target="_blank" rel="noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img className="item-shot" src={screenshotUrl(runId, itemShots[it.element])} alt={`Capture ${it.element}`} />
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {heals.length > 0 && (
              <div className="heals">
                <div className="small"><strong>{heals.length} élément(s) avaient changé sur le site</strong> :
                  le run les a retrouvés tout seul.</div>
                <ul className="heal-list">
                  {heals.map((h) => {
                    const st = findStep(steps, h.stepId);
                    return (
                      <li key={h.stepId}>
                        {st ? sentence(st) : h.stepId} · trouvé par {h.how} · <code>{h.new}</code>
                      </li>
                    );
                  })}
                </ul>
                {flow && (healsApplied
                  ? <span className="small muted">Flow mis à jour avec les nouveaux sélecteurs.</span>
                  : <button className="sm primary" onClick={() => act(async () => {
                      await api.saveFlow({ ...flow, definition: { ...flow.definition,
                        steps: applyHeals(flow.definition.steps ?? [], heals) } });
                      setHealsApplied(true);
                      toast.show("Flow mis à jour : les prochains runs iront directement au bon élément.");
                    })}>Mettre à jour le flow</button>)}
              </div>
            )}
          </div>
          {lastShot?.screenshot && (
            <a href={screenshotUrl(runId, lastShot.screenshot)} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="summary-shot" src={screenshotUrl(runId, lastShot.screenshot)} alt="Dernière capture" />
            </a>
          )}
        </div>
      )}

      <div className="run-grid">
        <div className="stack">
          <div className="card flush">
            <div className="panel-head">
              <h2 style={{ margin: 0 }}>{finished ? (videoOk ? "Vidéo du run" : "Dernière image") : "En direct"}</h2>
              {!finished && currentStep && <span className="small muted ellipsis">Step en cours : {sentence(currentStep)}</span>}
            </div>
            <div className="live-screen">
              {!finished && (
                // eslint-disable-next-line @next/next/no-img-element
                <img ref={frameRef} alt="Page du run en direct" style={{ display: hasFrame ? "block" : "none" }} />
              )}
              {!finished && !hasFrame && (
                <div className="rec-empty">
                  {run?.status === "QUEUED" ? "Le run attend son tour…" : "Connexion à la vue en direct…"}
                </div>
              )}
              {finished && videoOk !== false && (
                <video key={videoTry} controls preload="metadata" src={`${runVideoUrl(runId)}?t=${videoTry}`}
                       style={{ display: videoOk ? "block" : "none", width: "100%" }}
                       onLoadedMetadata={() => setVideoOk(true)}
                       onError={() => {
                         // la vidéo arrive quelques secondes après la fin du run
                         if (videoTry < 6) setTimeout(() => setVideoTry((t) => t + 1), 3000);
                         else setVideoOk(false);
                       }} />
              )}
              {finished && !videoOk && (lastShot?.screenshot
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={screenshotUrl(runId, lastShot.screenshot)} alt="Dernière capture" />
                : <div className="rec-empty">Pas de capture pour ce run.</div>)}
            </div>
          </div>

          <div className="card flush">
            <div className="tabs" style={{ margin: 0, padding: "0 12px", alignItems: "center" }}>
              <button className={tab === "log" ? "active" : ""} onClick={() => setTab("log")}>Journal ({logs.length})</button>
              <button className={tab === "data" ? "active" : ""} onClick={() => setTab("data")}>Données ({totalRows})</button>
              <span className="spacer" />
              {tab === "log" && (
                <label className="check small"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Alertes et erreurs</label>
              )}
            </div>
            {tab === "log" && (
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
            )}
            {tab === "data" && (
              <div style={{ padding: 12 }}>
                {names.length === 0 ? <div className="empty">Aucune donnée extraite.</div> : (
                  <>
                    <div className="row" style={{ marginBottom: 8 }}>
                      {names.map((n) => (
                        <button key={n} className={`sm ${n === activeDataset ? "primary" : ""}`} onClick={() => setDataset(n)}>
                          {n} ({datasets[n].length})
                        </button>
                      ))}
                      <span className="spacer" />
                      <a className="btn sm" href={csvUrl(runId, activeDataset)}>Télécharger CSV</a>
                    </div>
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
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <aside className="card sticky">
          <div className="panel-head" style={{ padding: "0 0 8px" }}>
            <h2 style={{ margin: 0 }}>Steps</h2>
            <span className="small muted">{run?.stepsDone ?? 0} exécuté(s)</span>
          </div>
          {!flow && <div className="small muted">Chargement du flow…</div>}
          {flow && <RunSteps steps={steps} status={status} current={finished ? null : current} />}
          {flow && <p className="help">Le flow est affiché tel qu'il est enregistré maintenant.</p>}
        </aside>
      </div>
      {toast.node}
    </>
  );
}
