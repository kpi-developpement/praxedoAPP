"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EditorContext } from "@/components/EditorContext";
import { announceRun } from "@/components/RunDock";
import FilesLauncher from "@/components/FilesLauncher";
import LaunchVariables, { launchFields, launchReady, mergedVariables } from "@/components/LaunchVariables";
import KeyValueEditor from "@/components/KeyValueEditor";
import RulesEditor from "@/components/RulesEditor";
import ScannerPanel from "@/components/ScannerPanel";
import SettingsEditor from "@/components/SettingsEditor";
import StepList from "@/components/StepList";
import { useToast } from "@/components/useToast";
import { api, flowRecordingUrl } from "@/lib/api";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import { cleanUrl, isSecretName } from "@/lib/secrets";
import { countSteps, previewTemplate } from "@/lib/steps";
import type { Flow, FlowDefinition, Run } from "@/lib/types";

const normalize = (d: Partial<FlowDefinition>): FlowDefinition => ({
  ...d,
  steps: d.steps ?? [],
  errorRules: d.errorRules ?? [],
  variables: d.variables ?? {},
  settings: d.settings ?? {},
});

type Tab = "steps" | "rules" | "variables" | "settings" | "json" | "runs";

export default function FlowEditorPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const flowId = Number(id);
  const toast = useToast();

  const [flow, setFlow] = useState<Flow | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [hasRecording, setHasRecording] = useState(false);
  const [tab, setTab] = useState<Tab>("steps");
  const [json, setJson] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [runVars, setRunVars] = useState<Record<string, string> | null>(null);
  const [rememberVars, setRememberVars] = useState(true);
  const [retryRunId, setRetryRunId] = useState<number | undefined>(undefined);
  const [filesOpen, setFilesOpen] = useState(false);
  const [selectorRequest, setSelectorRequest] =
    useState<{ selector: string; nonce: number; apply?: (selector: string) => void }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.flow(flowId).then((f) => {
      f.definition = normalize(f.definition);
      setFlow(f);
      setSaved(JSON.stringify(f));
    }).catch((e) => toast.show(e.message, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowId]);

  useEffect(() => {
    if (tab === "runs") api.runs(flowId).then(setRuns).catch(() => undefined);
    if (tab === "json" && flow) setJson(JSON.stringify(flow.definition, null, 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const dirty = flow !== null && JSON.stringify(flow) !== saved;

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const setDef = useCallback((patch: Partial<FlowDefinition>) => {
    setFlow((f) => (f ? { ...f, definition: { ...f.definition, ...patch } } : f));
  }, []);

  const save = async (): Promise<boolean> => {
    if (!flow) return false;
    setBusy(true);
    try {
      const updated = await api.saveFlow(flow);
      updated.definition = normalize(updated.definition);
      setFlow(updated);
      setSaved(JSON.stringify(updated));
      toast.show("Flow enregistré");
      return true;
    } catch (e) {
      toast.show(`Enregistrement impossible : ${(e as Error).message}`, true);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const validate = async () => {
    if (!flow) return;
    try {
      const r = await api.validate(flow.definition);
      toast.show(r.ok ? "Flow valide" : r.errors.map((e) => `${e.path}: ${e.message}`).join(" · "), !r.ok);
    } catch (e) {
      toast.show(`Validation impossible : ${(e as Error).message}`, true);
    }
  };

  const run = async (variables?: Record<string, string>) => {
    if (!flow) return;
    if (dirty && !(await save())) return;
    try {
      // Le run tourne en arrière-plan : on reste sur l'éditeur, le panneau montre le navigateur en direct.
      announceRun(await api.startRun(flow.id, variables));
      setRunVars(null);
    } catch (e) {
      toast.show((e as Error).message, true);
    }
  };

  useEffect(() => {
    // arrivée depuis « Lancer » sur l'accueil pour un flow qui prend des fichiers
    const q = new URLSearchParams(window.location.search);
    if (flow?.definition.fileInput && q.get("launch") === "1") {
      if (q.get("retry")) setRetryRunId(Number(q.get("retry")));
      setFilesOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow?.id]);

  const editorApi = useMemo(() => ({
    testSelector: (selector: string, apply?: (selector: string) => void) =>
      setSelectorRequest({ selector, nonce: Date.now(), apply }),
    def: flow?.definition,
    setVariable: (name: string, value: string) =>
      setFlow((f) => (f ? { ...f, definition: { ...f.definition, variables: { ...(f.definition.variables ?? {}), [name]: value } } } : f)),
  }), [flow?.definition]);

  if (!flow) return <div className="empty">Chargement…</div>;
  const def = flow.definition;
  const vars = def.variables ?? {};
  /** Ouvre l'enregistreur à cet endroit du flow (il rejoue les steps d'avant). Les changements non enregistrés sont gardés d'abord. */
  const openBrowserAt = async (index: number, kind: "after" | "replace") => {
    if (dirty && !(await save())) return;
    router.push(`/recorder?flowId=${flow.id}&${kind}=${index}`);
  };

  const scanUrl = previewTemplate(def.startUrl ?? "", vars as Record<string, string>);

  return (
    <EditorContext.Provider value={editorApi}>
      <div className="page-head">
        <Link href="/">← Flows</Link>
        <input value={flow.name} onChange={(e) => setFlow({ ...flow, name: e.target.value })}
               style={{ fontSize: 18, fontWeight: 600, width: 380 }} />
        {dirty && <span className="badge warn">modifié</span>}
        <span className="grow" />
        <button onClick={() => openBrowserAt(def.steps.length - 1, "after")}>
          {def.steps.length ? "Continuer dans le navigateur" : "Enregistrer des steps"}
        </button>
        <button onClick={validate}>Vérifier</button>
        <button onClick={save} disabled={!dirty || busy}>Enregistrer</button>
        <button className="primary"
                onClick={async () => {
                  if (def.fileInput) {
                    // flow qui prend des fichiers : choix du dossier et des sous-dossiers d'abord
                    if (dirty && !(await save())) return;
                    setFilesOpen(true);
                  } else if (launchFields(def).required.length || launchFields(def).optional.length) {
                    setRunVars({});
                  } else run();
                }}>
          Lancer
        </button>
      </div>

      {filesOpen && flow && (
        <FilesLauncher flow={flow} onClose={() => setFilesOpen(false)} retryRunId={retryRunId}
                       onFlowSaved={(f) => { f.definition = normalize(f.definition); setFlow(f); setSaved(JSON.stringify(f)); }}
                       onStarted={(r, total) => { setFilesOpen(false); announceRun(r, total); }} />
      )}

      {runVars && (
        <div className="card" style={{ marginBottom: 16 }}>
          <LaunchVariables def={def} value={{ values: runVars, remember: rememberVars }}
                           onChange={(v) => { setRunVars(v.values); setRememberVars(v.remember); }} />
          <div className="row end" style={{ marginTop: 12 }}>
            <button onClick={() => setRunVars(null)}>Annuler</button>
            <button className="primary" disabled={!launchReady(def, { values: runVars, remember: rememberVars })}
                    onClick={async () => {
                      const given = Object.fromEntries(Object.entries(runVars).filter(([, v]) => v.trim() !== ""));
                      if (rememberVars && Object.keys(given).length) {
                        setDef({ variables: mergedVariables(def, { values: runVars, remember: true }) });
                        const f = await api.saveFlow({ ...flow, definition: { ...def, variables: mergedVariables(def, { values: runVars, remember: true }) } })
                          .catch((e) => { toast.show((e as Error).message, true); return null; });
                        if (!f) return;
                        f.definition = normalize(f.definition);
                        setFlow(f);
                        setSaved(JSON.stringify(f));
                      }
                      run(given);
                    }}>Lancer le run</button>
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="fields" style={{ marginBottom: 16 }}>
            <label className="field wide"><span>Page de départ (optionnel, accepte les {"{{variables}}"})</span>
              <input className="mono" placeholder="https://app.exemple.com/login" value={def.startUrl ?? ""}
                     onChange={(e) => setDef({ startUrl: e.target.value })}
                     onBlur={(e) => { const c = cleanUrl(e.target.value); if (c !== e.target.value) setDef({ startUrl: c }); }} />
            </label>
            <label className="field wide"><span>Description</span>
              <input value={flow.description ?? ""} onChange={(e) => setFlow({ ...flow, description: e.target.value })} />
            </label>
          </div>

          <div className="tabs">
            {([
              ["steps", `Steps (${countSteps(def.steps)})`],
              ["rules", `Règles d'erreur (${def.errorRules?.length ?? 0})`],
              ["variables", `Variables (${Object.keys(vars).length})`],
              ["settings", "Réglages"],
              ["json", "JSON"],
              ["runs", "Exécutions"],
            ] as [Tab, string][]).map(([t, label]) => (
              <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{label}</button>
            ))}
          </div>

          {tab === "steps" && (
            <details className="recording" style={{ display: hasRecording ? "block" : "none" }}>
              <summary>Revoir la vidéo de l&apos;enregistrement</summary>
              <div className="video-box">
                <video controls preload="metadata" src={flowRecordingUrl(flow.id)}
                       onLoadedMetadata={() => setHasRecording(true)} onError={() => setHasRecording(false)} />
              </div>
            </details>
          )}
          {tab === "steps" && (
            <StepList steps={def.steps} onChange={(steps) => setDef({ steps })} onBrowserAt={openBrowserAt} emptyHint={
              <div className="stack" style={{ alignItems: "center" }}>
                <span>Ce flow n'a pas encore de step.</span>
                <span className="small">Le plus simple : ouvrez le site dans l'enregistreur et faites vos actions.</span>
                <Link className="btn primary" href={`/recorder?flowId=${flow.id}`}>Enregistrer les steps</Link>
                <span className="small">ou utilisez le scanner à droite, ou « + Ajouter un step » ci-dessous.</span>
              </div>
            } />
          )}
          {tab === "rules" && <RulesEditor rules={def.errorRules ?? []} onChange={(errorRules) => setDef({ errorRules })} />}
          {tab === "variables" && (
            <div className="stack">
              <p className="help" style={{ margin: 0 }}>
                Utilisables partout avec {"{{nom}}"}. Aussi disponibles : {"{{loop.number}}"}, {"{{loop.selector}}"},
                {" {{item.Colonne}}"}, {"{{datasets.nom|count}}"}, {"{{run.id}}"}.
              </p>
              <KeyValueEditor value={vars as Record<string, string>} onChange={(variables) => setDef({ variables })}
                              secret={(n) => isSecretName(n, def.secrets)} />
            </div>
          )}
          {tab === "settings" && <SettingsEditor value={def.settings ?? {}} onChange={(settings) => setDef({ settings })} />}
          {tab === "json" && (
            <div className="stack">
              <textarea className="mono" style={{ minHeight: 420 }} value={json} onChange={(e) => setJson(e.target.value)} />
              <div className="row end">
                <button onClick={() => navigator.clipboard?.writeText(json)}>Copier</button>
                <button className="primary" onClick={() => {
                  try {
                    const parsed = JSON.parse(json) as Partial<FlowDefinition>;
                    setFlow({ ...flow, definition: normalize(parsed) });
                    toast.show("JSON appliqué (pensez à enregistrer)");
                  } catch (e) {
                    toast.show(`JSON invalide : ${(e as Error).message}`, true);
                  }
                }}>Appliquer</button>
              </div>
            </div>
          )}
          {tab === "runs" && (
            <table className="data">
              <thead><tr><th>#</th><th>Statut</th><th>Steps</th><th>Début</th><th>Erreur</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/runs/${r.id}`}>#{r.id}</Link></td>
                    <td><span className={`badge ${r.status}`}>{RUN_STATUS_LABEL[r.status]}</span></td>
                    <td>{r.stepsDone}</td>
                    <td className="small">{r.createdAt ? new Date(r.createdAt).toLocaleString("fr-FR") : ""}</td>
                    <td className="small">{r.error}</td>
                  </tr>
                ))}
                {runs.length === 0 && <tr><td colSpan={5} className="empty">Aucune exécution</td></tr>}
              </tbody>
            </table>
          )}
        </div>

        <aside className="card sticky">
          <ScannerPanel
            defaultUrl={scanUrl}
            sessionKey={`flow-${flow.id}`}
            selectorRequest={selectorRequest}
            onAddStep={(step) => {
              setDef({ steps: [...def.steps, step] });
              setTab("steps");
              toast.show("Step ajouté à la fin du flow");
            }}
          />
        </aside>
      </div>
      {toast.node}
    </EditorContext.Provider>
  );
}
