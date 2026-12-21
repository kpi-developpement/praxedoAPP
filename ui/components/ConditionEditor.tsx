"use client";

import { CONDITION_KINDS } from "@/lib/steps";
import type { Condition, ConditionKind } from "@/lib/types";

export default function ConditionEditor({ value, onChange }: { value?: Condition; onChange: (c: Condition) => void }) {
  const cond: Condition = value ?? { kind: "selectorExists" };
  const needs = CONDITION_KINDS.find((k) => k.value === cond.kind)?.needs ?? [];
  const set = (patch: Partial<Condition>) => onChange({ ...cond, ...patch });
  return (
    <div className="fields">
      <label className="field">
        <span>Type</span>
        <select value={cond.kind} onChange={(e) => set({ kind: e.target.value as ConditionKind })}>
          {CONDITION_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
      </label>
      {needs.includes("selector") && (
        <label className="field"><span>Sélecteur</span>
          <input className="mono" value={cond.selector ?? ""} onChange={(e) => set({ selector: e.target.value })} />
        </label>
      )}
      {needs.includes("text") && (
        <label className="field"><span>Texte</span>
          <input value={cond.text ?? ""} onChange={(e) => set({ text: e.target.value })} />
        </label>
      )}
      {needs.includes("variable") && (
        <label className="field"><span>Variable</span>
          <input className="mono" placeholder="statut ou item.Statut" value={cond.variable ?? ""}
                 onChange={(e) => set({ variable: e.target.value })} />
        </label>
      )}
      {needs.includes("value") && (
        <label className="field"><span>Valeur</span>
          <input value={cond.value ?? ""} onChange={(e) => set({ value: e.target.value })} />
        </label>
      )}
      <label className="check" style={{ alignSelf: "end", paddingBottom: 6 }}>
        <input type="checkbox" checked={!!cond.negate} onChange={(e) => set({ negate: e.target.checked })} />
        Inverser (NON)
      </label>
    </div>
  );
}
