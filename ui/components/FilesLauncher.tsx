"use client";

import { AlertTriangle, CheckCircle2, FolderOpen, Upload, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import LaunchVariables, { launchFields, launchReady, mergedVariables, type LaunchValues } from "@/components/LaunchVariables";
import { rememberedFolders, rememberFolders } from "@/lib/myRuns";

import { api, uploadFlowFiles, type UploadedFile } from "@/lib/api";
import { defaultPicks, fileKey, formatSize, groupByFolder, lastSegment, latestFile, type FolderGroup } from "@/lib/files";
import { previewTemplate } from "@/lib/steps";
import type { Flow, Run } from "@/lib/types";

const DEFAULT_EXT = [".xlsx", ".xls", ".xlsm", ".xlsb", ".csv"];

/**
 * Lancement d'un flow qui prend des fichiers : on choisit le dossier principal sur son PC (« Parcourir »),
 * on coche les sous-dossiers, l'app envoie les fichiers au serveur et montre ceux déjà envoyés par un run
 * précédent (décochés), puis lance le run. Les copies sont supprimées du serveur à la fin du run.
 */
export default function FilesLauncher({ flow, onClose, onStarted, onFlowSaved, retryRunId }: {
  flow: Flow;
  onClose: () => void;
  onStarted: (run: Run, total: number) => void;
  /** Le flow a été enregistré (identifiant / mot de passe retenus). */
  onFlowSaved?: (flow: Flow) => void;
  /** « Relancer les fichiers en échec » : seuls les fichiers en échec ou à vérifier de ce run restent cochés. */
  retryRunId?: number;
}) {
  const input = flow.definition.fileInput!;
  const vars = Object.fromEntries(Object.entries(flow.definition.variables ?? {}).map(([k, v]) => [k, String(v)]));
  const rootHint = previewTemplate(input.rootHint ?? "", vars);
  const extensions = input.extensions?.length ? input.extensions : DEFAULT_EXT;

  const picker = useRef<HTMLInputElement>(null);
  const [root, setRoot] = useState("");
  const [groups, setGroups] = useState<FolderGroup[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  // Fichiers pris dans chaque sous-dossier : par défaut le dernier modifié ; « Voir les fichiers » pour changer.
  const [picks, setPicks] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [current, setCurrent] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState<{ batchId: string; files: UploadedFile[] } | null>(null);
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [login, setLogin] = useState<LaunchValues>({ values: {}, remember: true });
  const loginOk = launchReady(flow.definition, login);
  const hasLogin = launchFields(flow.definition).required.length + launchFields(flow.definition).optional.length > 0;

  const onPick = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).map((file) => ({
      file, name: file.name, path: (file as File & { webkitRelativePath: string }).webkitRelativePath || file.name,
    }));
    const res = groupByFolder(files, input.folders ?? [], extensions);
    setRoot(res.root);
    setGroups(res.groups);
    setPicks(defaultPicks(res.groups));
    setOpened({});
    // Sur ce PC, on reprend les sous-dossiers choisis la dernière fois.
    const saved = rememberedFolders(flow.id);
    setChecked(Object.fromEntries(res.groups.map((g) => [g.name, !g.missing && (saved && g.name in saved ? saved[g.name] : !!g.wanted)])));
    setUploaded(null);
    setError("");
  };

  const chosen = useMemo(() => groups.filter((g) => checked[g.name] && !g.missing)
    .flatMap((g) => g.files.filter((f) => picks[fileKey(f)])), [groups, checked, picks]);
  const chosenBytes = chosen.reduce((n, f) => n + f.file.size, 0);
  const expectedRoot = lastSegment(rootHint);
  const wrongRoot = root && expectedRoot && root !== expectedRoot;

  const prepare = async () => {
    setError("");
    setProgress(0);
    try {
      const res = await uploadFlowFiles(flow.id, chosen.map((c) => ({ file: c.file, folder: c.folder })),
        (p, cur) => { setProgress(p); if (cur) setCurrent(cur); });
      setUploaded(res);
      // Déjà envoyé avec succès par un run précédent : décoché, pour ne pas l'injecter deux fois sans le voir.
      let retry: Set<string> | null = null;
      if (retryRunId) {
        const prev = await api.run(retryRunId).catch(() => null);
        retry = new Set((prev?.output?.items ?? []).filter((i) => i.status !== "ok").map((i) => `${i.dossier}/${i.nom}`));
      }
      setKeep(Object.fromEntries(res.files.map((f) => [f.id, retry
        ? retry.has(`${f.folder}/${f.name}`)
        : !f.previous.some((p) => p.status === "ok")])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  const launch = async () => {
    if (!uploaded) return;
    setStarting(true);
    try {
      const ids = uploaded.files.filter((f) => keep[f.id]).map((f) => f.id);
      rememberFolders(flow.id, checked);
      const given = Object.fromEntries(Object.entries(login.values).filter(([, v]) => v.trim() !== ""));
      if (login.remember && Object.keys(given).length) {
        const saved = await api.saveFlow({ ...flow, definition: { ...flow.definition, variables: mergedVariables(flow.definition, login) } });
        onFlowSaved?.(saved);
      }
      onStarted(await api.startRunWithFiles(flow.id, uploaded.batchId, ids, given), ids.length);
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  };

  const already = uploaded?.files.filter((f) => f.previous.length > 0) ?? [];
  const selected = uploaded?.files.filter((f) => keep[f.id]).length ?? 0;

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal files-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 6 }}>
          <h2 style={{ margin: 0 }}>Lancer « {flow.name} »</h2>
          <span className="spacer" />
          <button className="icon ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {hasLogin && (
          <div className="files-step">
            <span className="files-n">0</span>
            <div className="stack" style={{ gap: 6, flex: 1 }}>
              <LaunchVariables def={flow.definition} value={login} onChange={setLogin} />
            </div>
          </div>
        )}
        {retryRunId && !uploaded && (
          <div className="small muted" style={{ margin: "0 0 8px 34px" }}>
            Relance du run #{retryRunId} : seuls les fichiers en échec ou à vérifier resteront cochés.
          </div>
        )}
        {!uploaded && (
          <>
            <div className="files-step">
              <span className="files-n">1</span>
              <div className="stack" style={{ gap: 6, flex: 1 }}>
                <strong>Choisir le dossier principal</strong>
                {rootHint && <span className="small muted">Dossier attendu : <span className="mono">{rootHint}</span></span>}
                <span className="small muted">
                  Dans la fenêtre Windows, allez dans ce dossier, sélectionnez-le et cliquez « Importer ». Le navigateur demande
                  ensuite de confirmer : cliquez « Importer » (rien ne part avant l&apos;étape 3).
                </span>
                <div>
                  <button className="primary" onClick={() => picker.current?.click()}><FolderOpen size={15} /> Parcourir…</button>
                  {root && <span className="small" style={{ marginLeft: 10 }}>Choisi : <strong>{root}</strong></span>}
                </div>
                {wrongRoot && (
                  <span className="files-warn"><AlertTriangle size={13} /> Ce n&apos;est pas « {expectedRoot} » : vérifiez que c&apos;est le bon dossier.</span>
                )}
                {/* webkitdirectory : seul moyen de choisir un dossier qui marche aussi sur une adresse http du réseau local */}
                <input ref={picker} type="file" hidden multiple
                       {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                       onChange={(e) => { onPick(e.target.files); e.target.value = ""; }} />
              </div>
            </div>

            {groups.length > 0 && (
              <div className="files-step">
                <span className="files-n">2</span>
                <div className="stack" style={{ gap: 6, flex: 1 }}>
                  <strong>Sous-dossiers à prendre</strong>
                  <div className="folder-list">
                    {groups.map((g) => {
                      const taken = g.files.filter((f) => picks[fileKey(f)]);
                      const latest = latestFile(g.files);
                      return (
                        <div key={g.name} className="folder-block">
                          <div className={`folder-row ${g.missing ? "missing" : ""} ${!g.wanted ? "other" : ""}`}>
                            <input type="checkbox" disabled={g.missing} checked={!!checked[g.name]}
                                   onChange={(e) => setChecked((c) => ({ ...c, [g.name]: e.target.checked }))} />
                            <span className="folder-name">{g.name}</span>
                            {g.missing
                              ? <span className="files-warn"><AlertTriangle size={13} /> introuvable dans ce dossier</span>
                              : (
                                <span className="small muted ellipsis folder-pick">
                                  {taken.length === 1 && taken[0] === latest
                                    ? <>dernier modifié : <strong>{taken[0].name}</strong></>
                                    : taken.length === 0 ? "aucun fichier choisi" : `${taken.length} fichier(s) choisi(s)`}
                                  {g.wanted && g.wanted !== g.name ? ` · « ${g.wanted} »` : ""}
                                </span>
                              )}
                            {!g.missing && g.files.length > 0 && (
                              <button type="button" className="sm ghost" onClick={() => setOpened((o) => ({ ...o, [g.name]: !o[g.name] }))}>
                                {opened[g.name] ? "Masquer" : `Voir les fichiers (${g.files.length})`}
                              </button>
                            )}
                          </div>
                          {opened[g.name] && (
                            <ul className="folder-files">
                              {[...g.files].sort((a, b) => b.file.lastModified - a.file.lastModified).map((f) => (
                                <li key={fileKey(f)}>
                                  <label className="check small">
                                    <input type="checkbox" checked={!!picks[fileKey(f)]}
                                           onChange={(e) => {
                                             setPicks((p) => ({ ...p, [fileKey(f)]: e.target.checked }));
                                             if (e.target.checked) setChecked((c) => ({ ...c, [g.name]: true }));
                                           }} />
                                    <span className="ellipsis">{f.folder !== g.name ? `${f.folder.slice(g.name.length + 1)}/` : ""}{f.name}</span>
                                  </label>
                                  <span className="small muted">{new Date(f.file.lastModified).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</span>
                                  <span className="small muted">{formatSize(f.file.size)}</span>
                                  {f === latest && <span className="badge tpl-badge">le plus récent</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="row">
                    <button className="primary" disabled={!chosen.length || progress !== null} onClick={prepare}>
                      <Upload size={15} /> {progress !== null ? `Envoi au serveur… ${Math.round(progress * 100)} %` : `Préparer ${chosen.length} fichier(s)`}
                    </button>
                    {progress === null && chosen.length > 0 && <span className="small muted">{formatSize(chosenBytes)} au total</span>}
                    {progress !== null && <span className="prep-bar"><span style={{ width: `${progress * 100}%` }} /></span>}
                  </div>
                  {progress !== null && current && <span className="small muted ellipsis">En cours : {current}</span>}
                </div>
              </div>
            )}
          </>
        )}

        {uploaded && (
          <div className="files-step">
            <span className="files-n">3</span>
            <div className="stack" style={{ gap: 6, flex: 1 }}>
              <strong>Fichiers à injecter, dans cet ordre</strong>
              {already.length > 0 && (
                <span className="files-warn">
                  <AlertTriangle size={13} /> {already.length} fichier(s) identique(s) déjà envoyé(s) par un run précédent :
                  ceux réussis sont décochés pour ne pas les injecter deux fois.
                </span>
              )}
              <ol className="file-list">
                {uploaded.files.map((f) => {
                  const last = f.previous[0];
                  return (
                    <li key={f.id}>
                      <label>
                        <input type="checkbox" checked={!!keep[f.id]} onChange={(e) => setKeep((k) => ({ ...k, [f.id]: e.target.checked }))} />
                        <span className="small muted">{f.folder}</span>
                        <span>{f.name}</span>
                        {last && (
                          <span className={`badge ${last.status === "ok" ? "success" : last.status === "failed" ? "error" : "warn"}`}>
                            {last.status === "ok" ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                            déjà envoyé · run #{last.runId} · {last.status === "ok" ? "réussi" : last.status === "failed" ? "échec" : "à vérifier"}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ol>
              <div className="row">
                <button onClick={() => setUploaded(null)}>Retour</button>
                <button className="primary" disabled={!selected || starting || !loginOk} onClick={launch}
                        title={loginOk ? "" : "Remplissez d'abord l'identifiant et le mot de passe"}>
                  {starting ? "Lancement…" : `Lancer avec ${selected} fichier(s)`}
                </button>
              </div>
              <span className="small muted">Les copies des fichiers sont supprimées du serveur à la fin du run.</span>
            </div>
          </div>
        )}
        {error && <div className="files-warn" style={{ marginTop: 8 }}><AlertTriangle size={13} /> {error}</div>}
      </div>
    </div>
  );
}
