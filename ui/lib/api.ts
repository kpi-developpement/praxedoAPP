import type { Flow, FlowDefinition, Notification, Run, RunLog, ScanResult } from "./types";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080").replace(/\/$/, "");

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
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
  runs: (flowId?: number) => request<Run[]>(`/api/runs${flowId ? `?flowId=${flowId}` : ""}`),
  run: (id: number) => request<Run>(`/api/runs/${id}`),
  logs: (id: number) => request<RunLog[]>(`/api/runs/${id}/logs`),
  stopRun: (id: number) => request<Run>(`/api/runs/${id}/stop`, { method: "POST" }),
  scan: (url: string, sessionKey?: string, waitForSelector?: string) =>
    request<ScanResult>("/api/scan", {
      method: "POST",
      body: JSON.stringify({ url, sessionKey, waitForSelector: waitForSelector || null }),
    }),
  testSelector: (url: string, selector: string, sessionKey?: string) =>
    request<{ count: number; samples: string[] }>("/api/scan/selector", {
      method: "POST",
      body: JSON.stringify({ url, selector, sessionKey }),
    }),
  notifications: () => request<{ unread: number; items: Notification[] }>("/api/notifications"),
  readAllNotifications: () => request<void>("/api/notifications/read-all", { method: "POST" }),
  workerHealth: () => request<{ status: string }>("/api/worker/health"),
};

export const screenshotUrl = (runId: number, name: string) => `${API_URL}/api/runs/${runId}/screenshots/${name}`;
export const csvUrl = (runId: number, dataset: string) =>
  `${API_URL}/api/runs/${runId}/datasets/${encodeURIComponent(dataset)}.csv`;
export const streamUrl = (runId: number) => `${API_URL}/api/runs/${runId}/stream`;
