import { isSecretName, isStoredSecret } from "./secrets.ts";
import type { FlowDefinition, Step } from "./types";

const KNOWN: Record<string, string> = {
  identifiant: "Identifiant",
  username: "Identifiant",
  login: "Identifiant",
  email: "Adresse e-mail",
  motdepasse: "Mot de passe",
  password: "Mot de passe",
  messagesucces: "Message de réussite du site",
};

function walk(steps: Step[] | undefined, out: Step[]) {
  for (const s of steps ?? []) {
    out.push(s);
    walk(s.steps, out);
    walk(s.then, out);
    walk(s.else, out);
  }
  return out;
}

/** Variables utilisées par le flow ({{nom}}), sans les variables de boucle (item, loop) ni la liste des fichiers. */
export function usedVariables(def: FlowDefinition): string[] {
  const text = JSON.stringify([def.startUrl ?? "", walk(def.steps, [])]);
  const names = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([A-Za-zÀ-ÿ_][\w.À-ÿ]*)\s*\}\}/g)) {
    const root = m[1].split(".")[0];
    if (["item", "loop", "row", "index"].includes(root)) continue;
    if (def.fileInput && root === def.fileInput.variable) continue;
    names.add(root);
  }
  return [...names];
}

export function isOptionalVariable(name: string, def: FlowDefinition): boolean {
  return (def.optionalVariables ?? []).includes(name);
}

/** Variables à demander avant de lancer : utilisées, obligatoires et vides. */
export function missingVariables(def: FlowDefinition): string[] {
  const vars = def.variables ?? {};
  return usedVariables(def).filter((n) => !isOptionalVariable(n, def) && !isStoredSecret(vars[n]) && !String(vars[n] ?? "").trim());
}

/** Nom lisible : « motDePasse » -> « Mot de passe ». */
export function variableLabel(name: string, def?: FlowDefinition): string {
  const custom = def?.variableLabels?.[name];
  if (custom) return custom;
  const known = KNOWN[name.toLowerCase()];
  if (known) return known;
  const words = name.replace(/([a-zà-ÿ0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function variableHelp(name: string, def?: FlowDefinition): string | undefined {
  return def?.variableHelp?.[name];
}

export function isSecretVariable(name: string, def?: FlowDefinition): boolean {
  return isSecretName(name, def?.secrets);
}

/** Variables citées dans un texte de step : « Saisir {{identifiant}} » -> ["identifiant"]. */
export function variablesIn(text: string | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([A-Za-zÀ-ÿ_][\w.À-ÿ]*)\s*\}\}/g)) {
    const root = m[1].split(".")[0];
    if (!["item", "loop", "row", "index"].includes(root) && !out.includes(root)) out.push(root);
  }
  return out;
}

/**
 * Message affiché par le site après un fichier réussi -> message de réussite réutilisable pour tous les fichiers :
 * on enlève le nom du fichier. « Fichier « a.xlsx » importé avec succès » -> « importé avec succès ».
 */
export function successMessageFrom(message: string, fileName?: string): string {
  let parts = [message];
  if (fileName) parts = message.split(fileName);
  const best = parts
    .flatMap((p) => p.split(" · "))
    .map((p) => p.replace(/^[\s«»"'“”:·,.-]+|[\s«»"'“”:·,.-]+$/g, "").replace(/^Fichier$/i, ""))
    .sort((a, b) => b.length - a.length)[0] ?? "";
  return best.trim();
}
