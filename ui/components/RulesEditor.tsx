"use client";

import { moveItem } from "@/lib/steps";
import type { ErrorKind, ErrorRule } from "@/lib/types";

const KINDS: { value: ErrorKind; label: string }[] = [
  { value: "any", label: "toute erreur" },
  { value: "not_found", label: "élément introuvable" },
  { value: "timeout", label: "timeout" },
  { value: "navigation", label: "page inaccessible" },
  { value: "assertion", label: "vérification échouée" },
  { value: "script", label: "autre erreur" },
];

const TEMPLATES: { label: string; rule: ErrorRule }[] = [
  {
    label: "Texte d'erreur sur la page → rafraîchir + notifier",
    rule: { name: "Erreur affichée", watch: true, kinds: ["any"], textOnPage: "Erreur", notify: true,
      refresh: true, waitMs: 1000, then: "skip", maxAttempts: 3 },
  },
  {
    label: "Élément introuvable → rafraîchir et réessayer",
    rule: { name: "Introuvable", kinds: ["not_found", "timeout"], refresh: true, then: "retry", maxAttempts: 2 },
  },
  {
    label: "Session expirée → notifier et arrêter",
    rule: { name: "Session expirée", watch: true, kinds: ["any"], urlContains: "login", notify: true,
      message: "La session a expiré", then: "stop", maxAttempts: 1 },
  },
];

export default function RulesEditor({ rules, onChange }: { rules: ErrorRule[]; onChange: (r: ErrorRule[]) => void }) {
  const set = (i: number, patch: Partial<ErrorRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="stack">
      <p className="help" style={{ margin: 0 }}>
        Le moniteur d'erreurs applique la première règle qui correspond. Une règle « surveillance » regarde aussi
        la page après chaque step (texte, élément ou URL), même sans erreur technique. Sans règle, le run s'arrête.
      </p>
      {rules.map((rule, i) => (
        <div className="card" key={i} style={{ background: "var(--surface-2)" }}>
          <div className="row" style={{ marginBottom: 10 }}>
            <strong>{i + 1}.</strong>
            <input value={rule.name} onChange={(e) => set(i, { name: e.target.value })} style={{ flex: 1 }} />
            <button className="icon ghost" onClick={() => onChange(moveItem(rules, i, -1))}>↑</button>
            <button className="icon ghost" onClick={() => onChange(moveItem(rules, i, 1))}>↓</button>
            <button className="icon ghost danger" onClick={() => onChange(rules.filter((_, j) => j !== i))}>×</button>
          </div>
          <h3>Quand</h3>
          <div className="chips" style={{ marginBottom: 8 }}>
            {KINDS.map((k) => {
              const on = (rule.kinds ?? ["any"]).includes(k.value);
              return (
                <span key={k.value} className={`chip ${on ? "on" : ""}`}
                      onClick={() => {
                        const current = rule.kinds ?? ["any"];
                        const next = on ? current.filter((x) => x !== k.value) : [...current, k.value];
                        set(i, { kinds: next.length ? next : ["any"] });
                      }}>{k.label}</span>
              );
            })}
          </div>
          <div className="fields">
            <label className="field"><span>et la page contient le texte</span>
              <input value={rule.textOnPage ?? ""} onChange={(e) => set(i, { textOnPage: e.target.value || undefined })} />
            </label>
            <label className="field"><span>et cet élément est visible</span>
              <input className="mono" value={rule.selectorVisible ?? ""}
                     onChange={(e) => set(i, { selectorVisible: e.target.value || undefined })} />
            </label>
            <label className="field"><span>et l'URL contient</span>
              <input value={rule.urlContains ?? ""} onChange={(e) => set(i, { urlContains: e.target.value || undefined })} />
            </label>
            <label className="check" style={{ alignSelf: "end", paddingBottom: 6 }}>
              <input type="checkbox" checked={!!rule.watch} onChange={(e) => set(i, { watch: e.target.checked })} />
              Surveiller la page après chaque step
            </label>
          </div>
          <h3 style={{ marginTop: 12 }}>Alors</h3>
          <div className="fields">
            <label className="check"><input type="checkbox" checked={!!rule.notify}
                                            onChange={(e) => set(i, { notify: e.target.checked })} /> Notifier</label>
            <label className="check"><input type="checkbox" checked={!!rule.refresh}
                                            onChange={(e) => set(i, { refresh: e.target.checked })} /> Rafraîchir la page</label>
            <label className="field"><span>Attendre (ms)</span>
              <input type="number" min={0} value={rule.waitMs ?? 0} onChange={(e) => set(i, { waitMs: Number(e.target.value) })} />
            </label>
            <label className="field"><span>Ensuite</span>
              <select value={rule.then ?? "stop"} onChange={(e) => set(i, { then: e.target.value as ErrorRule["then"] })}>
                <option value="retry">Refaire le step</option>
                <option value="skip">Continuer au step suivant</option>
                <option value="stop">Arrêter le run</option>
              </select>
            </label>
            <label className="field"><span>Tentatives max</span>
              <input type="number" min={1} value={rule.maxAttempts ?? 2}
                     onChange={(e) => set(i, { maxAttempts: Number(e.target.value) })} />
            </label>
            {rule.notify && (
              <label className="field wide"><span>Message de notification</span>
                <input value={rule.message ?? ""} onChange={(e) => set(i, { message: e.target.value || undefined })} />
              </label>
            )}
          </div>
        </div>
      ))}
      <div className="row">
        <button onClick={() => onChange([...rules, { name: `Règle ${rules.length + 1}`, kinds: ["any"], then: "stop", maxAttempts: 2 }])}>
          + Nouvelle règle
        </button>
        <select value="" onChange={(e) => {
          const t = TEMPLATES[Number(e.target.value)];
          if (t) onChange([...rules, { ...t.rule }]);
        }}>
          <option value="">Ajouter un modèle…</option>
          {TEMPLATES.map((t, i) => <option key={i} value={i}>{t.label}</option>)}
        </select>
      </div>
    </div>
  );
}
