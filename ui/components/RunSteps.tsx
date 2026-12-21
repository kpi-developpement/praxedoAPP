"use client";

import { GROUP_COLORS, SPEC_BY_TYPE, sentence } from "@/lib/steps";
import type { Step } from "@/lib/types";

export type StepState = "running" | "done" | "failed" | "skipped";

export interface StepStatus {
  state: StepState;
  ms?: number;
  /** Nombre de passages (boucles). */
  count: number;
}

const ICON: Record<StepState | "todo", string> = {
  todo: "○",
  running: "◉",
  done: "✓",
  failed: "✗",
  skipped: "↷",
};

/** Liste des steps d'un run, en lecture seule, avec l'état de chacun (vue en direct). */
export default function RunSteps({ steps, status, current, prefix = "" }: {
  steps: Step[];
  status: Record<string, StepStatus>;
  current?: string | null;
  prefix?: string;
}) {
  return (
    <ol className="run-steps">
      {steps.filter((s) => s.enabled !== false).map((step, i) => {
        const st = status[step.id];
        const state = st?.state ?? "todo";
        const isCurrent = current === step.id && state === "running";
        const spec = SPEC_BY_TYPE[step.type];
        return (
          <li key={step.id} className={`run-step ${state} ${isCurrent ? "current" : ""}`}>
            <div className="run-step-row">
              <span className="run-step-icon">{ICON[state]}</span>
              <span className="step-num">{prefix}{i + 1}</span>
              <span className="step-dot" style={{ background: spec ? GROUP_COLORS[spec.group] : "#999" }} />
              <span className="run-step-text">{sentence(step)}</span>
              {st && st.count > 1 && <span className="badge">×{st.count}</span>}
              {st?.ms !== undefined && state === "done" && <span className="small muted">{st.ms} ms</span>}
            </div>
            {step.type === "loop" && step.steps && step.steps.length > 0 && (
              <RunSteps steps={step.steps} status={status} current={current} prefix={`${prefix}${i + 1}.`} />
            )}
            {step.type === "if" && (
              <>
                {(step.then ?? []).length > 0 && (
                  <RunSteps steps={step.then!} status={status} current={current} prefix={`${prefix}${i + 1}.a`} />
                )}
                {(step.else ?? []).length > 0 && (
                  <RunSteps steps={step.else!} status={status} current={current} prefix={`${prefix}${i + 1}.b`} />
                )}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
