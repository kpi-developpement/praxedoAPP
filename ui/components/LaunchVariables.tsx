"use client";

import { KeyRound } from "lucide-react";

import { isStoredSecret } from "@/lib/secrets";
import type { FlowDefinition } from "@/lib/types";
import { isSecretVariable, missingVariables, usedVariables, variableHelp, variableLabel } from "@/lib/variables";

export interface LaunchValues {
  values: Record<string, string>;
  remember: boolean;
}

/** Les variables à remplir avant de lancer, demandées en mots simples (« Identifiant », « Mot de passe »). */
export function launchFields(def: FlowDefinition): { required: string[]; optional: string[] } {
  const required = missingVariables(def);
  const optional = (def.optionalVariables ?? []).filter((n) => usedVariables(def).includes(n)
    && !String(def.variables?.[n] ?? "").trim());
  return { required, optional };
}

export function launchReady(def: FlowDefinition, v: LaunchValues): boolean {
  return launchFields(def).required.every((n) => (v.values[n] ?? "").trim() !== "");
}

/** Variables à enregistrer dans le flow (« Retenir ») : seulement celles remplies ici. */
export function mergedVariables(def: FlowDefinition, v: LaunchValues): Record<string, string> {
  const out = { ...(def.variables ?? {}) } as Record<string, string>;
  for (const [k, val] of Object.entries(v.values)) if (val.trim() !== "") out[k] = val;
  return out;
}

export default function LaunchVariables({ def, value, onChange }: {
  def: FlowDefinition;
  value: LaunchValues;
  onChange: (v: LaunchValues) => void;
}) {
  const { required, optional } = launchFields(def);
  if (!required.length && !optional.length) return null;
  const set = (name: string, val: string) => onChange({ ...value, values: { ...value.values, [name]: val } });

  const field = (name: string, opt: boolean) => {
    const secret = isSecretVariable(name, def);
    const stored = isStoredSecret(def.variables?.[name]);
    return (
      <label key={name} className="field">
        <span>{variableLabel(name, def)}{opt && <span className="muted"> (optionnel)</span>}</span>
        <input type={secret ? "password" : "text"} autoComplete={secret ? "new-password" : "off"}
               placeholder={stored ? "déjà enregistré" : ""}
               value={value.values[name] ?? ""} onChange={(e) => set(name, e.target.value)} />
        {variableHelp(name, def) && <span className="help">{variableHelp(name, def)}</span>}
      </label>
    );
  };

  return (
    <div className="launch-vars">
      <div className="row" style={{ gap: 8 }}>
        <KeyRound size={16} />
        <strong>Connexion au site</strong>
      </div>
      {required.length > 0 && (
        <span className="small muted">Ces informations manquent pour que le robot puisse se connecter.</span>
      )}
      <div className="launch-grid">
        {required.map((n) => field(n, false))}
        {optional.map((n) => field(n, true))}
      </div>
      <label className="check small">
        <input type="checkbox" checked={value.remember} onChange={(e) => onChange({ ...value, remember: e.target.checked })} />
        Retenir pour ce flow (le mot de passe est enregistré chiffré)
      </label>
    </div>
  );
}
