"use client";

import { ArrowRight, CircleDot, History, Play, Plus, Search, Workflow, Wrench } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";

import { api } from "@/lib/api";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import type { Flow, Run } from "@/lib/types";

import { announceRun } from "./RunDock";

interface Item {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ComponentType<{ size?: number }>;
  run: () => void;
}

/** Palette de commandes (Ctrl+K) : aller n'importe où, ouvrir ou lancer un flow, au clavier. */
export default function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      }
      if (e.key === "Escape" && open) onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setIndex(0);
    api.flows().then(setFlows).catch(() => undefined);
    api.runs().then((r) => setRuns(r.slice(0, 5))).catch(() => undefined);
    setTimeout(() => input.current?.focus(), 30);
  }, [open]);

  const go = (href: string) => () => {
    onOpenChange(false);
    router.push(href);
  };

  const items: Item[] = useMemo(() => {
    const base: Item[] = [
      { id: "p-flows", group: "Pages", label: "Flows", icon: Workflow, run: go("/") },
      { id: "p-rec", group: "Pages", label: "Enregistreur", hint: "créer des steps en utilisant le site", icon: CircleDot, run: go("/recorder") },
      { id: "p-runs", group: "Pages", label: "Exécutions", icon: History, run: go("/runs") },
      { id: "p-tools", group: "Pages", label: "Outils", hint: "bookmarklet sélecteur", icon: Wrench, run: go("/tools") },
      {
        id: "a-new", group: "Actions", label: "Créer un flow vide", icon: Plus, run: () => {
          onOpenChange(false);
          api.createFlow("Nouveau flow", { startUrl: "", steps: [], errorRules: [], variables: {},
            settings: { defaultDelayMs: 500, stepTimeoutMs: 10000, screenshotOnError: true, notifyOnFailure: true } })
            .then((f) => router.push(`/flows/${f.id}`));
        },
      },
    ];
    for (const f of flows) {
      base.push({ id: `f-${f.id}`, group: "Flows", label: f.name, hint: "ouvrir", icon: Workflow, run: go(`/flows/${f.id}`) });
      base.push({
        id: `r-${f.id}`, group: "Lancer", label: `Lancer « ${f.name} »`, icon: Play, run: () => {
          onOpenChange(false);
          api.startRun(f.id).then(announceRun);
        },
      });
    }
    for (const r of runs) {
      base.push({ id: `run-${r.id}`, group: "Exécutions récentes", label: `Run #${r.id} · ${r.flowName}`,
        hint: RUN_STATUS_LABEL[r.status], icon: History, run: go(`/runs/${r.id}`) });
    }
    const q = query.trim().toLowerCase();
    return q ? base.filter((i) => `${i.label} ${i.group} ${i.hint ?? ""}`.toLowerCase().includes(q)) : base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flows, runs, query]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, items.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
    if (e.key === "Enter") items[index]?.run();
  };

  let lastGroup = "";
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="palette-backdrop" onMouseDown={() => onOpenChange(false)}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div className="palette" role="dialog" aria-label="Palette de commandes" onMouseDown={(e) => e.stopPropagation()}
                      initial={{ opacity: 0, y: -12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.98 }}>
            <div className="palette-search">
              <Search size={18} />
              <input ref={input} value={query} placeholder="Aller à une page, ouvrir ou lancer un flow…"
                     onChange={(e) => { setQuery(e.target.value); setIndex(0); }} onKeyDown={onKeyDown} />
              <kbd>Échap</kbd>
            </div>
            <div className="palette-list">
              {items.length === 0 && <div className="empty">Aucun résultat</div>}
              {items.map((item, i) => {
                const header = item.group !== lastGroup ? item.group : null;
                lastGroup = item.group;
                const Icon = item.icon;
                return (
                  <div key={item.id}>
                    {header && <div className="palette-group">{header}</div>}
                    <button className={`palette-item ${i === index ? "on" : ""}`} onMouseEnter={() => setIndex(i)} onClick={item.run}>
                      <Icon size={16} />
                      <span className="ellipsis" style={{ flex: 1 }}>{item.label}</span>
                      {item.hint && <span className="small muted">{item.hint}</span>}
                      {i === index && <ArrowRight size={14} />}
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
