import type { Flow, FlowDefinition, HtmlConversion, Notification, Run, RunLog, ScanResult, SelectorTest } from "./types";

const RAW_API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080").replace(/\/$/, "");

/**
 * URL du backend. Une valeur qui commence par ":" (ex: ":7322") veut dire
 * « même machine que la page, sur ce port » : l'UI marche alors depuis n'importe quelle IP ou nom.
 */
export function apiBase(): string {
  return resolveApiUrl(RAW_API_URL, typeof window === "undefined" ? undefined : window.location);
}

const RAW_WORKER_URL = (process.env.NEXT_PUBLIC_WORKER_URL || "http://localhost:8000").replace(/\/$/, "");

function workerSocketBase(): string {
  const base = resolveApiUrl(RAW_WORKER_URL, typeof window === "undefined" ? undefined : window.location);
  return base.replace(/^http/, "ws");
}

/** Adresse WebSocket de l'enregistreur sur le worker (":1236" = même machine que la page). */
export function recorderSocketUrl(id: string, key: string): string {
  return `${workerSocketBase()}/recorder/ws/${id}?key=${encodeURIComponent(key)}`;
}

/** Adresse WebSocket de la vue en direct d'un run. */
export function runLiveUrl(runId: number, key: string): string {
  return `${workerSocketBase()}/runs/${runId}/live?key=${encodeURIComponent(key)}`;
}

export function resolveApiUrl(raw: string, location?: { protocol: string; hostname: string }): string {
  if (!raw.startsWith(":")) return raw;
  if (!location) return `http://localhost${raw}`;
  return `${location.protocol}//${location.hostname}${raw}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      message = body.error || body.detail || JSON.stringify(body);
    } catch {
      /* corps non JSON */
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  flows: () => request<Flow[]>("/api/flows"),
  flow: (id: number) => request<Flow>(`/api/flows/${id}`),
  createFlow: (name: string, definition: FlowDefinition, description?: string) =>
    request<Flow>("/api/flows", { method: "POST", body: JSON.stringify({ name, description, definition }) }),
  saveFlow: (flow: Flow) =>
    request<Flow>(`/api/flows/${flow.id}`, {
      method: "PUT",
      body: JSON.stringify({ name: flow.name, description: flow.description, definition: flow.definition }),
    }),
  duplicateFlow: (id: number) => request<Flow>(`/api/flows/${id}/duplicate`, { method: "POST" }),
  deleteFlow: (id: number) => request<void>(`/api/flows/${id}`, { method: "DELETE" }),
  validate: (definition: FlowDefinition) =>
    request<{ ok: boolean; errors: { path: string; message: string }[] }>("/api/validate", {
      method: "POST",
      body: JSON.stringify(definition),
    }),
  startRun: (flowId: number, variables?: Record<string, string>) =>
    request<Run>(`/api/flows/${flowId}/runs`, { method: "POST", body: JSON.stringify({ variables }) }),
  startRunWithFiles: (flowId: number, batchId: string, fileIds: string[], variables?: Record<string, string>) =>
    request<Run>(`/api/flows/${flowId}/runs/with-files`, {
      method: "POST", body: JSON.stringify({ batchId, fileIds, variables: variables ?? {} }),
    }),
  runs: (flowId?: number) => request<Run[]>(`/api/runs${flowId ? `?flowId=${flowId}` : ""}`),
  run: (id: number) => request<Run>(`/api/runs/${id}`),
  logs: (id: number) => request<RunLog[]>(`/api/runs/${id}/logs`),
  stopRun: (id: number) => request<Run>(`/api/runs/${id}/stop`, { method: "POST" }),
  pauseRun: (id: number) => request<Run>(`/api/runs/${id}/pause`, { method: "POST" }),
  resumeRun: (id: number) => request<Run>(`/api/runs/${id}/resume`, { method: "POST" }),
  scan: (url: string, sessionKey?: string, waitForSelector?: string) =>
    request<ScanResult>("/api/scan", {
      method: "POST",
      body: JSON.stringify({ url, sessionKey, waitForSelector: waitForSelector || null }),
    }),
  testSelector: (url: string, selector: string, sessionKey?: string) =>
    request<SelectorTest>("/api/scan/selector", {
      method: "POST",
      body: JSON.stringify({ url, selector, sessionKey }),
    }),
  selectorFromHtml: (html: string) =>
    request<HtmlConversion>("/api/selector/from-html", { method: "POST", body: JSON.stringify({ html }) }),
  /** replayUntil : rejouer d'abord les N premiers steps du flow (ajout ou correction d'un step au milieu). */
  startRecorder: (url: string, flowId?: number, replayUntil?: number) =>
    request<{ id: string; key: string }>("/api/recorder/sessions", {
      method: "POST",
      body: JSON.stringify({ url, flowId: flowId ?? null, replayUntil: replayUntil ?? null }),
    }),
  stopRecorder: (id: string) => request<void>(`/api/recorder/sessions/${id}`, { method: "DELETE" }),
  notifications: () => request<{ unread: number; items: Notification[] }>("/api/notifications"),
  readAllNotifications: () => request<void>("/api/notifications/read-all", { method: "POST" }),
  workerHealth: () => request<{ status: string }>("/api/worker/health"),
};

export const runVideoUrl = (runId: number) => `${apiBase()}/api/runs/${runId}/video`;
export const flowRecordingUrl = (flowId: number) => `${apiBase()}/api/flows/${flowId}/recording`;
export const screenshotUrl = (runId: number, name: string) => `${apiBase()}/api/runs/${runId}/screenshots/${name}`;
export const csvUrl = (runId: number, dataset: string) =>
  `${apiBase()}/api/runs/${runId}/datasets/${encodeURIComponent(dataset)}.csv`;
export const streamUrl = (runId: number) => `${apiBase()}/api/runs/${runId}/stream`;

/** Le texte collé est-il un élément HTML (« Copier l'élément » de l'inspecteur) ? */
export const looksLikeHtml = (text?: string | null) => !!text && text.trimStart().startsWith("<") && text.includes(">");

export interface UploadedFile {
  id: string;
  name: string;
  folder: string;
  size: number;
  sha256: string;
  previous: { runId: number; at: string; status: "ok" | "unconfirmed" | "failed" }[];
}

/** Envoie un seul fichier dans un lot ; renvoie le statut HTTP (0 = pas de réponse du serveur). */
function sendOne(flowId: number, batchId: string, f: { file: File; folder: string },
                 onBytes: (loaded: number) => void): Promise<{ status: number; body: string }> {
  return new Promise((resolve) => {
    const form = new FormData();
    form.append("batchId", batchId);
    form.append("files", f.file, f.file.name);
    form.append("folders", f.folder);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${apiBase()}/api/flows/${flowId}/files`);
    xhr.timeout = 30 * 60 * 1000;
    xhr.upload.onprogress = (e) => e.lengthComputable && onBytes(e.loaded * (f.file.size / Math.max(e.total, 1)));
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => resolve({ status: 0, body: "" });
    xhr.ontimeout = () => resolve({ status: 0, body: "délai dépassé" });
    xhr.send(form);
  });
}

function errorText(body: string): string {
  try {
    const j = JSON.parse(body);
    return j.error || j.detail || body;
  } catch {
    return body.slice(0, 200);
  }
}

/** Le serveur de l'app répond-il ? (pour dire la vraie cause d'un envoi qui n'a pas abouti) */
async function serverAnswers(flowId: number): Promise<boolean> {
  try {
    const res = await fetch(`${apiBase()}/api/flows/${flowId}`, { cache: "no-store" });
    return res.status > 0;
  } catch {
    return false;
  }
}

/** Le fichier peut-il être lu sur ce PC ? (fichier OneDrive pas téléchargé, ouvert ou déplacé depuis le choix) */
async function readable(file: File): Promise<boolean> {
  try {
    await file.slice(0, Math.min(file.size, 64)).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

/**
 * Envoie au serveur les fichiers choisis (avec leur sous-dossier), UN PAR REQUÊTE, deux à la fois, avec
 * jusqu'à 3 essais par fichier si la connexion coupe. onProgress reçoit 0..1 et le fichier en cours.
 * En cas d'échec, le message dit ce qui a vraiment échoué (serveur, fichier illisible, taille, place).
 */
export async function uploadFlowFiles(flowId: number, files: { file: File; folder: string }[],
                                      onProgress: (p: number, current?: string) => void):
  Promise<{ batchId: string; files: UploadedFile[] }> {
  const totalBytes = files.reduce((n, f) => n + f.file.size, 0) || 1;
  const label = (f: { file: File; folder: string }) => `${f.folder} / ${f.file.name}`;

  for (const f of files) {
    if (!(await readable(f.file))) {
      throw new Error(`Le fichier « ${label(f)} » ne peut pas être lu sur ce PC. S'il est dans OneDrive, faites `
        + `clic droit > « Toujours conserver sur cet appareil », ou fermez-le dans Excel, puis rechoisissez le dossier.`);
    }
  }

  let batchId: string;
  try {
    batchId = (await request<{ batchId: string }>(`/api/flows/${flowId}/files/batch`, {
      method: "POST", body: JSON.stringify({ totalBytes, count: files.length }),
    })).batchId;
  } catch (e) {
    if (e instanceof TypeError) {
      throw new Error(`Le serveur de l'app (${apiBase()}) ne répond pas depuis ce PC. S'il vient d'être mis à jour, `
        + `attendez une minute et réessayez ; sinon vérifiez que le port est ouvert.`);
    }
    throw e;
  }

  const loaded = new Array(files.length).fill(0);
  const results: UploadedFile[] = new Array(files.length);
  const report = (current?: string) => onProgress(loaded.reduce((a, b) => a + b, 0) / totalBytes, current);
  let next = 0;
  let failure: Error | null = null;

  const worker = async () => {
    while (!failure && next < files.length) {
      const i = next++;
      const f = files[i];
      let last = { status: 0, body: "" };
      for (let attempt = 1; attempt <= 3 && !failure; attempt++) {
        loaded[i] = 0;
        report(label(f));
        last = await sendOne(flowId, batchId, f, (b) => { loaded[i] = b; report(label(f)); });
        if (last.status >= 200 && last.status < 300) break;
        if (last.status >= 400 && last.status < 500) break; // refus clair : inutile de réessayer
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
      if (last.status >= 200 && last.status < 300) {
        results[i] = JSON.parse(last.body).files[0];
        loaded[i] = f.file.size;
        report();
        continue;
      }
      if (last.status === 0) {
        failure = new Error(await serverAnswers(flowId)
          ? `La connexion a été coupée pendant l'envoi de « ${label(f)} » (3 essais). Vérifiez le réseau du PC et réessayez.`
          : `Le serveur de l'app (${apiBase()}) a cessé de répondre pendant l'envoi de « ${label(f)} ». `
            + `Il redémarre peut-être : attendez une minute et réessayez.`);
      } else {
        failure = new Error(`« ${label(f)} » refusé par le serveur (${last.status}) : ${errorText(last.body)}`);
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (failure) throw failure;
  return { batchId, files: results };
}
