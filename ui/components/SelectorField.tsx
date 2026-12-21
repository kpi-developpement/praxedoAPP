"use client";

import { useEffect, useState } from "react";

import { api, looksLikeHtml } from "@/lib/api";
import { SPEC_BY_TYPE } from "@/lib/steps";
import type { HtmlConversion, Step, StepType } from "@/lib/types";

import { useEditor } from "./EditorContext";

/** Types de step qui visent un élément : on peut proposer de passer de l'un à l'autre. */
const ELEMENT_TYPES: StepType[] = ["click", "type", "select", "hover", "waitFor", "extract", "extractTable"];

interface Props {
  label: string;
  placeholder?: string;
  help?: string;
  step: Step;
  set: (patch: Partial<Step>) => void;
}

/**
 * Champ sélecteur « intelligent » : on peut y coller l'élément copié depuis l'inspecteur
 * (clic droit > Copier > Copier l'élément). Il est converti en sélecteur solide, avec les autres choix possibles
 * et le type de step conseillé (Saisir pour un champ, Cliquer pour un bouton...).
 */
export default function SelectorField({ label, placeholder, help, step, set }: Props) {
  const editor = useEditor();
  const value = step.selector ?? "";
  const [conv, setConv] = useState<HtmlConversion | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!looksLikeHtml(value)) return;
    const html = value;
    const timer = setTimeout(() => {
      api.selectorFromHtml(html)
        .then((c) => {
          setConv(c);
          setError(null);
          if (c.ok && c.selector) set({ selector: c.selector });
        })
        .catch((e) => setError(`Conversion impossible (${(e as Error).message}). Le worker la refera au lancement.`));
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const suggest = (action: StepType | null) =>
    action && action !== step.type && ELEMENT_TYPES.includes(step.type) && ELEMENT_TYPES.includes(action) ? action : null;

  const switchTo = suggest(conv?.action ?? null);

  return (
    <label className="field wide">
      <span>{label}</span>
      <div className="row">
        <input className="mono" style={{ flex: 1 }} placeholder={placeholder ?? "#id, .classe, ou collez l'élément HTML"}
               value={value} onChange={(e) => set({ selector: e.target.value })} />
        <button className="sm" type="button" disabled={!value}
                onClick={() => editor.testSelector(value, (s) => set({ selector: s }))}>Tester</button>
      </div>
      {help && <span className="help">{help}</span>}
      {!conv && !error && <span className="help">Astuce : dans l'inspecteur, clic droit sur l'élément &gt; Copier &gt; Copier l'élément, puis collez ici.</span>}
      {error && <span className="badge warn" style={{ whiteSpace: "normal" }}>{error}</span>}

      {conv && (
        <div className="card" style={{ padding: 10, marginTop: 4, background: "#fff" }}>
          <div className="row">
            <strong className="small">HTML collé</strong>
            <span className="small muted mono">{conv.description}</span>
            <span className="spacer" />
            <button className="icon ghost" type="button" title="Fermer" onClick={() => setConv(null)}>×</button>
          </div>

          {conv.ok && conv.selector && (
            <>
              <div className="small" style={{ marginTop: 4 }}>
                Sélecteur choisi : <code>{value}</code>
                {conv.candidates.find((c) => c.selector === value) && (
                  <span className="muted"> ({conv.candidates.find((c) => c.selector === value)?.reason})</span>
                )}
              </div>
              {conv.candidates.length > 1 && (
                <div className="chips" style={{ marginTop: 6 }}>
                  {conv.candidates.map((c) => (
                    <span key={c.selector} className={`chip mono ${c.selector === value ? "on" : ""}`} title={c.reason}
                          onClick={() => set({ selector: c.selector })}>{c.selector}</span>
                  ))}
                </div>
              )}
              {switchTo && (
                <div className="row" style={{ marginTop: 8 }}>
                  <span className="small">
                    Cet élément se {conv.action === "type" ? "remplit" : conv.action === "select" ? "choisit dans une liste" : "clique"} :
                  </span>
                  <button className="sm primary" type="button" onClick={() => set({ type: switchTo })}>
                    Passer en « {SPEC_BY_TYPE[switchTo].label} »
                  </button>
                </div>
              )}
            </>
          )}

          {!conv.ok && conv.options.length > 0 && (
            <div className="stack" style={{ gap: 4, marginTop: 6 }}>
              <span className="small">{conv.message}</span>
              {conv.options.map((o) => {
                const to = suggest(o.action);
                return (
                  <div key={o.selector} className="row">
                    <span className="small mono" style={{ flex: 1 }}>{o.description}</span>
                    <button className="sm" type="button" onClick={() => {
                      setConv({ ...conv, ok: true, selector: o.selector, reason: o.reason, action: o.action,
                        description: o.description, candidates: o.candidates, options: [] });
                      set(to ? { selector: o.selector, type: to } : { selector: o.selector });
                    }}>Choisir{to ? ` (${SPEC_BY_TYPE[to].label})` : ""}</button>
                  </div>
                );
              })}
            </div>
          )}
          {!conv.ok && conv.options.length === 0 && <span className="small">{conv.message}</span>}
        </div>
      )}
    </label>
  );
}
