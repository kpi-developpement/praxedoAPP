"use client";

import { MousePointerClick, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";

import { GROUP_COLORS, SPEC_BY_TYPE, cloneStep, moveItem, sentence, type FieldSpec } from "@/lib/steps";
import { isStoredSecret } from "@/lib/secrets";
import { isSecretVariable, variableHelp, variableLabel, variablesIn } from "@/lib/variables";
import type { Step } from "@/lib/types";

import AddStepMenu from "./AddStepMenu";
import ClickShot from "./ClickShot";
import ConditionEditor from "./ConditionEditor";
import { useEditor } from "./EditorContext";
import KeyValueEditor from "./KeyValueEditor";
import SelectorField from "./SelectorField";

interface ListProps {
  steps: Step[];
  onChange: (steps: Step[]) => void;
  prefix?: string;
  nested?: boolean;
  /** Message affiché quand la liste (principale) est vide. */
  emptyHint?: ReactNode;
  /** Ouvrir le navigateur à cet endroit du flow (liste principale seulement). */
  onBrowserAt?: (index: number, kind: "after" | "replace") => void;
}

/** Liste de steps éditable (récursive pour les boucles et les conditions). */
export default function StepList({ steps, onChange, prefix = "", nested = false, emptyHint, onBrowserAt }: ListProps) {
  const replace = (i: number, step: Step) => onChange(steps.map((s, j) => (j === i ? step : s)));
  return (
    <div className={`step-list ${nested ? "nested" : ""}`}>
      {steps.length === 0 && (nested
        ? <div className="small muted" style={{ padding: "4px 0" }}>Aucun step dans ce bloc.</div>
        : <div className="empty-box">{emptyHint ?? "Aucun step pour l'instant."}</div>)}
      {steps.map((step, i) => (
        <StepCard
          key={step.id}
          step={step}
          number={`${prefix}${i + 1}`}
          onChange={(s) => replace(i, s)}
          onDelete={() => onChange(steps.filter((_, j) => j !== i))}
          onDuplicate={() => onChange([...steps.slice(0, i + 1), cloneStep(step), ...steps.slice(i + 1)])}
          onBrowser={onBrowserAt ? (kind) => onBrowserAt(i, kind) : undefined}
          onMove={(d) => onChange(moveItem(steps, i, d))}
        />
      ))}
      <div>
        <AddStepMenu small={nested} onAdd={(s) => onChange([...steps, s])} />
      </div>
    </div>
  );
}

interface CardProps {
  step: Step;
  number: string;
  onChange: (step: Step) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMove: (delta: number) => void;
  onBrowser?: (kind: "after" | "replace") => void;
}

function StepCard({ step, number, onChange, onDelete, onDuplicate, onMove, onBrowser }: CardProps) {
  const [open, setOpen] = useState(false);
  const spec = SPEC_BY_TYPE[step.type];
  const set = (patch: Partial<Step>) => onChange({ ...step, ...patch });
  const disabled = step.enabled === false;
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div className={`step ${open ? "open" : ""} ${disabled ? "disabled" : ""}`}>
      <div className="step-head" onClick={() => setOpen(!open)}>
        <span className="step-num">{number}</span>
        {(step.ref?.clickShot || step.ref?.shot) && <ClickShot refInfo={step.ref} size="sm" />}
        <span className="step-dot" style={{ background: spec ? GROUP_COLORS[spec.group] : "#999" }} title={spec?.group} />
        <span className="step-text">
          <span className="step-title">{sentence(step)}</span>
          <span className="step-sub">
            {spec?.label ?? step.type}
            {step.label && step.selector ? ` · ${step.selector}` : ""}
            {(step.delayBeforeMs ?? 0) > 0 ? ` · attend ${(step.delayBeforeMs! / 1000).toLocaleString("fr-FR")} s avant` : ""}
          </span>
        </span>
        {(step.retries ?? 0) > 0 && <span className="badge">×{step.retries}</span>}
        {step.onError && step.onError !== "inherit" && <span className="badge warn">si erreur: {step.onError}</span>}
        <span className="step-actions" onClick={stop}>
          {onBrowser && (
            <>
              <button className="icon ghost browser-btn" title="Refaire ce step dans le navigateur (il s'ouvre sur la bonne page)"
                      onClick={() => onBrowser("replace")}><MousePointerClick size={14} /></button>
              <button className="icon ghost browser-btn" title="Ajouter un step après celui-ci, dans le navigateur (il s'ouvre sur la bonne page)"
                      onClick={() => onBrowser("after")}><Plus size={14} /></button>
            </>
          )}
          <button className="icon ghost" title="Monter" onClick={() => onMove(-1)}>↑</button>
          <button className="icon ghost" title="Descendre" onClick={() => onMove(1)}>↓</button>
          <button className="icon ghost" title="Dupliquer" onClick={onDuplicate}>⧉</button>
          <button className="icon ghost" title={disabled ? "Activer" : "Désactiver"}
                  onClick={() => set({ enabled: disabled ? true : false })}>{disabled ? "○" : "●"}</button>
          <button className="icon ghost danger" title="Supprimer" onClick={onDelete}>×</button>
        </span>
      </div>

      {open && (
        <div className="step-body">
          <p className="help" style={{ marginTop: 0 }}>{spec?.help}</p>
          {step.ref?.clickShot && <ClickShot refInfo={step.ref} size="lg" />}
          {step.ref && (
            <p className="help ref-note">
              Enregistré avec {step.ref.candidates?.length ?? 0} sélecteur(s) de secours et l'empreinte de l'élément :
              si le site change un peu, le run le retrouvera tout seul.
            </p>
          )}
          <div className="fields">
            <label className="field">
              <span>Nom du step (optionnel)</span>
              <input value={step.label ?? ""} onChange={(e) => set({ label: e.target.value || undefined })} />
            </label>
            {spec?.fields.filter((f) => !f.when || f.when(step)).map((f) => (
              <Field key={String(f.key)} spec={f} step={step} set={set} />
            ))}
          </div>

          <details className="advanced">
            <summary>Timing et erreurs</summary>
            <div className="fields" style={{ marginTop: 8 }}>
              <label className="field"><span>Attente avant (ms)</span>
                <input type="number" min={0} value={step.delayBeforeMs ?? ""}
                       onChange={(e) => set({ delayBeforeMs: num(e.target.value) })} />
              </label>
              <label className="field"><span>Attente après (ms, vide = défaut du flow)</span>
                <input type="number" min={0} value={step.delayAfterMs ?? ""}
                       onChange={(e) => set({ delayAfterMs: num(e.target.value) })} />
              </label>
              <label className="field"><span>Timeout (ms, vide = défaut)</span>
                <input type="number" min={0} value={step.timeoutMs ?? ""}
                       onChange={(e) => set({ timeoutMs: num(e.target.value) })} />
              </label>
              <label className="field"><span>Nouveaux essais</span>
                <input type="number" min={0} max={10} value={step.retries ?? 0}
                       onChange={(e) => set({ retries: num(e.target.value) ?? 0 })} />
              </label>
              <label className="field"><span>Si erreur</span>
                <select value={step.onError ?? "inherit"}
                        onChange={(e) => set({ onError: e.target.value as Step["onError"] })}>
                  <option value="inherit">Règles du flow</option>
                  <option value="retry">Réessayer</option>
                  <option value="refresh">Rafraîchir puis réessayer</option>
                  <option value="skip">Ignorer et continuer</option>
                  <option value="stop">Arrêter le run</option>
                </select>
              </label>
              <label className="field"><span>Id</span>
                <input className="mono" value={step.id} readOnly />
              </label>
            </div>
          </details>
        </div>
      )}

      {step.type === "loop" && (
        <div style={{ paddingBottom: 8 }}>
          <StepList nested steps={step.steps ?? []} prefix={`${number}.`} onChange={(steps) => set({ steps })} />
        </div>
      )}
      {step.type === "if" && (
        <div style={{ paddingBottom: 8 }}>
          <div className="branch-title">Alors</div>
          <StepList nested steps={step.then ?? []} prefix={`${number}.a`} onChange={(then) => set({ then })} />
          <div className="branch-title">Sinon</div>
          <StepList nested steps={step.else ?? []} prefix={`${number}.b`} onChange={(e) => set({ else: e })} />
        </div>
      )}
    </div>
  );
}

function num(v: string): number | undefined {
  if (v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * « Saisir {{identifiant}} » : la valeur de la variable se remplit ici, sans passer par l'onglet Variables.
 * Un mot de passe s'affiche masqué et reste enregistré chiffré.
 */
function VariableValues({ text }: { text?: string }) {
  const { def, setVariable } = useEditor();
  const names = variablesIn(text);
  if (!def || !setVariable || !names.length) return null;
  return (
    <>
      {names.map((n) => {
        const secret = isSecretVariable(n, def);
        const current = String(def.variables?.[n] ?? "");
        const stored = isStoredSecret(current);
        return (
          <label key={n} className="field var-value">
            <span>{variableLabel(n, def)} <span className="muted small">(valeur utilisée au lancement)</span></span>
            <input type={secret ? "password" : "text"} autoComplete={secret ? "new-password" : "off"}
                   placeholder={stored ? "déjà enregistré (laisser vide pour garder)" : secret ? "mot de passe" : "à remplir"}
                   value={stored ? "" : current}
                   onChange={(e) => setVariable(n, e.target.value === "" && stored ? current : e.target.value)} />
            {variableHelp(n, def)
              ? <span className="help">{variableHelp(n, def)}</span>
              : secret && <span className="help">Enregistré chiffré, jamais affiché ni copié dans les runs.</span>}
          </label>
        );
      })}
    </>
  );
}

function Field({ spec, step, set }: { spec: FieldSpec; step: Step; set: (p: Partial<Step>) => void }) {
  const value = step[spec.key];
  const key = spec.key;

  switch (spec.kind) {
    case "selector":
      return <SelectorField label={spec.label} placeholder={spec.placeholder} help={spec.help} step={step} set={set} />;
    case "number":
      return (
        <label className="field"><span>{spec.label}</span>
          <input type="number" value={(value as number) ?? ""} onChange={(e) => set({ [key]: num(e.target.value) } as Partial<Step>)} />
        </label>
      );
    case "textarea":
      return (
        <label className="field wide"><span>{spec.label}</span>
          <textarea className="mono" placeholder={spec.placeholder} value={(value as string) ?? ""}
                    onChange={(e) => set({ [key]: e.target.value } as Partial<Step>)} />
        </label>
      );
    case "checkbox":
      return (
        <label className="check" style={{ alignSelf: "end", paddingBottom: 6 }}>
          <input type="checkbox" checked={value === undefined ? !spec.off : value !== false}
                 onChange={(e) => set({ [key]: e.target.checked } as Partial<Step>)} />
          {spec.label}
        </label>
      );
    case "select":
      return (
        <label className="field"><span>{spec.label}</span>
          <select value={(value as string) ?? spec.options?.[0]?.value}
                  onChange={(e) => set({ [key]: e.target.value } as Partial<Step>)}>
            {spec.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      );
    case "columns":
      return (
        <label className="field wide"><span>{spec.label}</span>
          <input placeholder="N°, Client, Statut" value={((value as string[]) ?? []).join(", ")}
                 onChange={(e) => set({
                   columns: e.target.value.split(",").map((c) => c.trim()).filter(Boolean),
                 })} />
        </label>
      );
    case "fields":
      return (
        <div className="field wide">
          <span className="small muted">{spec.label}</span>
          <KeyValueEditor monoValue value={step.fields} onChange={(fields) => set({ fields })}
                          keyLabel="colonne" valueLabel="sous-sélecteur (vide = texte, @href = attribut)" />
          {spec.help && <span className="help">{spec.help}</span>}
        </div>
      );
    case "condition":
      return (
        <div className="field wide">
          <span className="small muted">{spec.label}</span>
          <ConditionEditor value={step.condition} onChange={(condition) => set({ condition })} />
        </div>
      );
    default:
      return (
        <>
          <label className={`field ${spec.kind === "url" ? "wide" : ""}`}><span>{spec.label}</span>
            <input className={spec.kind === "url" ? "mono" : ""} placeholder={spec.placeholder}
                   value={(value as string) ?? ""} onChange={(e) => set({ [key]: e.target.value } as Partial<Step>)} />
            {spec.help && <span className="help">{spec.help}</span>}
          </label>
          <VariableValues text={value as string | undefined} />
        </>
      );
  }
}
