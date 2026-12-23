/**
 * Runs lancés depuis CE navigateur. Chaque personne suit ses propres runs : le panneau en direct, le suivi sur
 * l'accueil et les notifications d'un run ne s'affichent que dans le navigateur qui l'a lancé.
 * (L'historique complet reste dans « Exécutions ».)
 */
const KEY = "praxedo.myRuns";
const MAX = 100;

export interface MyRun {
  id: number;
  flowId: number;
  /** Nombre de fichiers choisis au lancement (flow qui prend des fichiers). */
  total?: number;
  at: number;
}

export function myRuns(): MyRun[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as MyRun[];
  } catch {
    return [];
  }
}

export function rememberRun(id: number, flowId: number, total?: number) {
  const list = myRuns().filter((r) => r.id !== id);
  list.unshift({ id, flowId, total, at: Date.now() });
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
}

export function isMine(id?: number | null): boolean {
  return id != null && myRuns().some((r) => r.id === id);
}

export function myRun(id: number): MyRun | undefined {
  return myRuns().find((r) => r.id === id);
}

/** Choix des sous-dossiers gardés par flow, sur ce PC seulement. */
export function rememberFolders(flowId: number, checked: Record<string, boolean>) {
  localStorage.setItem(`praxedo.folders.${flowId}`, JSON.stringify(checked));
}

export function rememberedFolders(flowId: number): Record<string, boolean> | null {
  try {
    const raw = localStorage.getItem(`praxedo.folders.${flowId}`);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : null;
  } catch {
    return null;
  }
}
