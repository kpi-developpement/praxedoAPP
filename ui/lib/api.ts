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

/** Envoie au serveur les fichiers choisis (avec leur sous-dossier) ; onProgress reçoit 0..1. */
export function uploadFlowFiles(flowId: number, files: { file: File; folder: string }[],
                                onProgress: (p: number) => void): Promise<{ batchId: string; files: UploadedFile[] }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f.file, f.file.name);
      form.append("folders", f.folder);
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${apiBase()}/api/flows/${flowId}/files`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve(JSON.parse(xhr.responseText))
      : reject(new Error(`Envoi des fichiers refusé (${xhr.status}) ${xhr.responseText.slice(0, 200)}`)));
    xhr.onerror = () => reject(new Error("Envoi des fichiers impossible (serveur injoignable)"));
    xhr.send(form);
  });
}
