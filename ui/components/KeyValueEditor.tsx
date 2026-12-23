"use client";

import { isStoredSecret } from "@/lib/secrets";

/** Éditeur clé → valeur (variables du flow, champs d'extractList). */
export default function KeyValueEditor({
  value, onChange, keyLabel = "Nom", valueLabel = "Valeur", monoValue = false, secret,
}: {
  value?: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  keyLabel?: string;
  valueLabel?: string;
  monoValue?: boolean;
  /** Variables secrètes (mots de passe) : jamais affichées, gardées chiffrées par le serveur. */
  secret?: (name: string) => boolean;
}) {
  const entries = Object.entries(value ?? {});
  const update = (list: [string, string][]) => onChange(Object.fromEntries(list));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {entries.map(([k, v], i) => (
        <div className="row" key={i}>
          <input className="mono" style={{ width: 160 }} placeholder={keyLabel} value={k}
                 onChange={(e) => update(entries.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))} />
          {secret?.(k) ? (
            <input type="password" style={{ flex: 1 }} autoComplete="new-password"
                   placeholder={isStoredSecret(v) ? "Enregistré et chiffré · tapez pour le changer" : "Mot de passe (gardé chiffré)"}
                   value={isStoredSecret(v) ? "" : v}
                   onChange={(e) => update(entries.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
          ) : (
            <input className={monoValue ? "mono" : ""} style={{ flex: 1 }} placeholder={valueLabel} value={v}
                   onChange={(e) => update(entries.map((p, j) => (j === i ? [p[0], e.target.value] : p)))} />
          )}
          <button className="icon ghost" title="Supprimer" onClick={() => update(entries.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <div>
        <button className="sm" onClick={() => update([...entries, [`nom${entries.length + 1}`, ""]])}>+ Ajouter</button>
      </div>
    </div>
  );
}
