"use client";

import { useEffect, useRef, useState } from "react";

import { STEP_SPECS, newStep } from "@/lib/steps";
import type { Step } from "@/lib/types";

const GROUPS = ["Navigation", "Actions", "Attente", "Données", "Logique", "Autres"] as const;

export default function AddStepMenu({ onAdd, label = "+ Ajouter un step", small = false }: {
  onAdd: (step: Step) => void;
  label?: string;
  small?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div className="add-menu" ref={ref}>
      <button className={small ? "sm" : ""} onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div className="menu">
          {GROUPS.map((g) => (
            <div key={g}>
              <h4>{g}</h4>
              {STEP_SPECS.filter((s) => s.group === g).map((s) => (
                <button key={s.type} title={s.help} onClick={() => { onAdd(newStep(s.type)); setOpen(false); }}>
                  {s.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
