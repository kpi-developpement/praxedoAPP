"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EditorContext } from "@/components/EditorContext";
import StepList from "@/components/StepList";
import { useToast } from "@/components/useToast";
import { api, recorderSocketUrl } from "@/lib/api";
import { newStep } from "@/lib/steps";
import type { ElementRef, Flow, Step } from "@/lib/types";

/** Élément décrit par le worker (sélecteur déjà choisi par le même moteur que le HTML collé). */
interface Picked {
  selector: string;
  reason: string;
  description: string;
  action: Step["type"] | null;
  tag: string;
  isPassword: boolean;
  isTextField: boolean;
  isSelect: boolean;
  label: string;
  text: string;
  value: string;
  options: { value: string; label: string }[] | null;
  table: { selector: string; rows: number } | null;
  candidates: { selector: string; reason: string; count: number }[];
  ref?: ElementRef;
}

type Mode = "pick" | "navigate";
const SHORTCUTS = ["s", "n", "r", "z"];
const VIEW_W = 1280;
const VIEW_H = 800;

export default function RecorderPage() {
  const router = useRouter();
  const toast = useToast();
  const [flows, setFlows] = useState<Flow[]>([]);
  const [flowId, setFlowId] = useState<number | "">("");
  const [url, setUrl] = useState("");
  const [startUrl, setStartUrl] = useState("");
  const [currentUrl, setCurrentUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "starting" | "live" | "closed">("idle");
  const [hasFrame, setHasFrame] = useState(false);
  const [mode, setMode] = useState<Mode>("pick");
  const [record, setRecord] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ el: Picked; left: number; top: number; kind: "pick" | "select" } | null>(null);
  const [typed, setTyped] = useState("");
  const [varName, setVarName] = useState("");
  const [newName, setNewName] = useState("Flow enregistré");
  const [saving, setSaving] = useState(false);

  const ws = useRef<WebSocket | null>(null);
  const session = useRef<string | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const lastMove = useRef(0);
  const wheel = useRef<{ dx: number; dy: number; timer: ReturnType<typeof setTimeout> | null }>({ dx: 0, dy: 0, timer: null });

  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("flowId");
    if (fromQuery) setFlowId(Number(fromQuery));
    api.flows().then(setFlows).catch(() => undefined);
    return () => {
      ws.current?.close();
    };
  }, []);

  useEffect(() => {
    const flow = flows.find((f) => f.id === flowId);
    if (flow?.definition.startUrl && !url) setUrl(flow.definition.startUrl.replace(/\{\{[^}]+\}\}/g, ""));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowId, flows]);

  const send = useCallback((msg: Record<string, unknown>) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  const addStep = useCallback((step: Step) => setSteps((s) => [...s, step]), []);

  const start = async () => {
    if (!url) return;
    ws.current?.close();
    setStatus("starting");
    setHasFrame(false);
    setMenu(null);
    try {
      const s = await api.startRecorder(url, flowId === "" ? undefined : flowId);
      session.current = s.id;
      const socket = new WebSocket(recorderSocketUrl(s.id, s.key));
      ws.current = socket;
      socket.onopen = () => {
        setStatus("live");
        setStartUrl((u) => u || url);
        socket.send(JSON.stringify({ type: "mode", mode, record }));
        screen.current?.focus();
      };
      socket.onclose = () => setStatus((st) => (st === "live" || st === "starting" ? "closed" : st));
      socket.onerror = () => toast.show("Connexion au worker impossible (vérifiez le port du worker, 1236 par défaut).", true);
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "frame") {
          // L'image va directement dans la balise (pas de re-rendu React à chaque image : flux plus fluide).
          if (img.current) img.current.src = `data:image/jpeg;base64,${msg.data}`;
          setHasFrame(true);
        }
        else if (msg.type === "url" || msg.type === "ready") setCurrentUrl(msg.url);
        else if (msg.type === "step") addStep(msg.step as Step);
        else if (msg.type === "variable") setVariables((v) => ({ [msg.name]: v[msg.name] ?? "", ...v }));
        else if (msg.type === "picked" || msg.type === "selectOptions") openMenu(msg.element, msg.x, msg.y, msg.type === "picked" ? "pick" : "select");
        else if (msg.type === "tested") toast.show(`${msg.selector} : ${msg.count} élément(s) sur la page`, msg.count !== 1);
        else if (msg.type === "info") toast.show(msg.message);
        else if (msg.type === "error") toast.show(`Erreur : ${msg.message}`, true);
      };
    } catch (e) {
      setStatus("idle");
      toast.show((e as Error).message, true);
    }
  };

  const stop = () => {
    ws.current?.close();
    ws.current = null;
    setStatus("closed");
  };

  const openMenu = (el: Picked | null, x: number, y: number, kind: "pick" | "select") => {
    if (!el) {
      toast.show("Rien de cliquable à cet endroit.");
      return;
    }
    const box = img.current?.getBoundingClientRect();
    const scale = box ? box.width / VIEW_W : 1;
    setTyped(el.isPassword ? "" : el.value || "");
    setVarName(el.isPassword ? "motDePasse" : "");
    setMenu({ el, kind, left: Math.min(x * scale + 8, (box?.width ?? 600) - 310), top: Math.min(y * scale + 8, (box?.height ?? 400) - 40) });
  };

  const changeMode = (m: Mode, r: boolean) => {
    setMode(m);
    setRecord(r);
    setMenu(null);
    send({ type: "mode", mode: m, record: r });
    screen.current?.focus();
  };

  const undo = useCallback(() => setSteps((s) => s.slice(0, -1)), []);

  // Raccourcis : Alt+S sélectionner, Alt+N naviguer, Alt+R enregistrer, Alt+Z annuler le dernier step
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const k = e.key.toLowerCase();
      if (!SHORTCUTS.includes(k)) return;
      e.preventDefault();
      if (k === "s") changeMode("pick", false);
      if (k === "n") changeMode("navigate", false);
      if (k === "r") changeMode("navigate", !record);
      if (k === "z") undo();
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, undo]);

  // ---- souris et clavier vers la page du worker
  const point = (e: React.MouseEvent | React.WheelEvent) => {
    const box = img.current!.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - box.left) / box.width) * VIEW_W),
      y: Math.round(((e.clientY - box.top) / box.height) * VIEW_H),
    };
  };
  const onMove = (e: React.MouseEvent) => {
    const now = Date.now();
    if (now - lastMove.current < 50 || menu) return;
    lastMove.current = now;
    send({ type: "move", ...point(e) });
  };
  const onClick = (e: React.MouseEvent) => {
    screen.current?.focus();
    if (menu) {
      setMenu(null);
      return;
    }
    send({ type: "click", ...point(e) });
  };
  const onWheel = (e: React.WheelEvent) => {
    // On regroupe les petits mouvements de molette (défilement fluide sans inonder le worker).
    wheel.current.dx += e.deltaX;
    wheel.current.dy += e.deltaY;
    if (wheel.current.timer) return;
    wheel.current.timer = setTimeout(() => {
      send({ type: "wheel", dx: Math.round(wheel.current.dx), dy: Math.round(wheel.current.dy) });
      wheel.current = { dx: 0, dy: 0, timer: null };
    }, 60);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    if (mode === "navigate") send({ type: "dblclick", ...point(e) });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (status !== "live" || menu) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") return; // laissé à onPaste
    if (e.altKey && SHORTCUTS.includes(e.key.toLowerCase())) return; // raccourcis de l'enregistreur
    e.preventDefault();
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;
    const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.metaKey && "Meta"].filter(Boolean);
    send({ type: "key", key: mods.length && e.key.length === 1 ? `${mods.join("+")}+${e.key}` : e.key });
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    send({ type: "text", text: e.clipboardData.getData("text") });
  };

  // ---- actions du menu (mode sélection)
  const pickAction = (action: string) => {
    if (!menu) return;
    const el = menu.el;
    const label = el.text || el.label || undefined;
    if (action === "click") {
      addStep(newStep("click", { selector: el.selector, label, ref: el.ref }));
      send({ type: "perform", action: "click", selector: el.selector });
    } else if (action === "type") {
      if (el.isPassword) {
        const name = varName.trim() || "motDePasse";
        setVariables((v) => ({ ...v, [name]: v[name] ?? "" }));
        addStep(newStep("type", { selector: el.selector, value: `{{${name}}}`, label: label || "Mot de passe", ref: el.ref }));
      } else {
        addStep(newStep("type", { selector: el.selector, value: typed, label, ref: el.ref }));
      }
      // Le mot de passe tapé ici sert seulement à avancer dans cette session ; il n'est pas enregistré.
      send({ type: "perform", action: "type", selector: el.selector, value: typed });
    } else if (action === "hover") {
      addStep(newStep("hover", { selector: el.selector, label, ref: el.ref }));
      send({ type: "perform", action: "hover", selector: el.selector });
    } else if (action === "waitFor") {
      addStep(newStep("waitFor", { selector: el.selector, label, ref: el.ref }));
    } else if (action === "extract") {
      const name = (el.label || el.text || "valeur").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").slice(0, 3)
        .map((w, i) => (i ? w[0]?.toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("") || "valeur";
      addStep(newStep("extract", { selector: el.selector, saveAs: name, attribute: el.isTextField ? "value" : "text", label, ref: el.ref }));
    } else if (action === "table" && el.table) {
      addStep(newStep("extractTable", { selector: el.table.selector, dataset: "tableau", label: "Extraire le tableau" }));
    }
    setMenu(null);
    screen.current?.focus();
  };

  const chooseOption = (opt: { value: string; label: string }) => {
    if (!menu) return;
    const el = menu.el;
    if (menu.kind === "pick") addStep(newStep("select", { selector: el.selector, value: opt.label, label: el.label || undefined, ref: el.ref }));
    // En mode naviguer, le worker enregistre lui-même le choix si « Enregistrer » est activé.
    send({ type: "select", selector: el.selector, value: opt.value, label: opt.label, fieldLabel: el.label, ref: el.ref });
    setMenu(null);
    screen.current?.focus();
  };

  // ---- sauvegarde
  const definitionVariables = () => Object.fromEntries(Object.entries(variables).map(([k, v]) => [k, v]));

  const save = async () => {
    if (!steps.length) return;
    setSaving(true);
    try {
      let target: Flow;
      if (flowId === "") {
        target = await api.createFlow(newName.trim() || "Flow enregistré", {
          startUrl: startUrl || url,
          steps,
          errorRules: [],
          variables: definitionVariables(),
          settings: { defaultDelayMs: 500, stepTimeoutMs: 10000, screenshotOnError: true, notifyOnFailure: true },
        });
      } else {
        const flow = await api.flow(flowId);
        target = await api.saveFlow({
          ...flow,
          definition: {
            ...flow.definition,
            startUrl: flow.definition.startUrl || startUrl || url,
            steps: [...(flow.definition.steps ?? []), ...steps],
            variables: { ...definitionVariables(), ...(flow.definition.variables ?? {}) },
          },
        });
      }
      // La vidéo de cet enregistrement sera rangée avec le flow (le worker l'envoie à la fermeture).
      send({ type: "linkFlow", flowId: target.id });
      await new Promise((r) => setTimeout(r, 400));
      ws.current?.close();
      router.push(`/flows/${target.id}`);
    } catch (e) {
      toast.show(`Enregistrement impossible : ${(e as Error).message}`, true);
    } finally {
      setSaving(false);
    }
  };

  const editorApi = useMemo(() => ({
    testSelector: (selector: string) => {
      if (status === "live") send({ type: "test", selector });
      else toast.show("Démarrez la session pour tester un sélecteur sur la page.");
    },
  }), [send, status, toast]);

  const live = status === "live";

  return (
    <EditorContext.Provider value={editorApi}>
      <div className="page-head">
        <h1>Enregistreur</h1>
        <span className="small muted">Ouvrez le site, pointez les éléments, l'app crée les steps.</span>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row">
          <select value={flowId} onChange={(e) => setFlowId(e.target.value === "" ? "" : Number(e.target.value))}>
            <option value="">Nouveau flow</option>
            {flows.map((f) => <option key={f.id} value={f.id}>Ajouter à : {f.name}</option>)}
          </select>
          <input className="mono" style={{ flex: 1, minWidth: 260 }} placeholder="https://eu5.praxedo.com/..." value={url}
                 onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
          <button className="primary" onClick={start} disabled={!url || status === "starting"}>
            {status === "starting" ? "Ouverture…" : live ? "Rouvrir" : "Ouvrir"}
          </button>
          {live && <button onClick={stop}>Fermer</button>}
        </div>
        {flowId !== "" && (
          <p className="help" style={{ marginBottom: 0 }}>
            La session (cookies) du flow est réutilisée : si le flow s'est déjà connecté, vous êtes connecté ici aussi.
          </p>
        )}
      </div>

      <div className="rec-grid">
        <div className="stack">
          <div className="row">
            <div className="mode-toggle">
              <button className={mode === "pick" ? "on" : ""} title="Alt+S" onClick={() => changeMode("pick", false)}>Sélectionner</button>
              <button className={mode === "navigate" ? "on" : ""} title="Alt+N" onClick={() => changeMode("navigate", record)}>Naviguer</button>
            </div>
            <label className="check">
              <input type="checkbox" checked={record} onChange={(e) => changeMode("navigate", e.target.checked)} />
              {record && <span className="rec-dot" />}Enregistrer mes actions
            </label>
            <span className="spacer" />
            <button className="sm" disabled={!live} onClick={() => send({ type: "back" })}>← Retour</button>
            <button className="sm" disabled={!live} onClick={() => send({ type: "reload" })}>Rafraîchir</button>
          </div>
          <div className="small muted">
            Raccourcis : <span className="kbd">Alt</span>+<span className="kbd">S</span> sélectionner ·{" "}
            <span className="kbd">Alt</span>+<span className="kbd">N</span> naviguer ·{" "}
            <span className="kbd">Alt</span>+<span className="kbd">R</span> enregistrer ·{" "}
            <span className="kbd">Alt</span>+<span className="kbd">Z</span> annuler le dernier step
          </div>
          <div className="small muted mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {currentUrl || " "}
          </div>
          <p className="help" style={{ margin: 0 }}>
            {mode === "pick"
              ? "Sélectionner : cliquez un élément pour choisir quoi en faire (cliquer, saisir, extraire, attendre). L'action est aussi faite sur la page."
              : record
                ? "Enregistrement : utilisez le site normalement (clics, saisie, Entrée). Chaque action devient un step avec le délai réel. Les mots de passe deviennent une variable."
                : "Naviguer : utilisez le site sans rien enregistrer (ex : se connecter avant de commencer)."}
          </p>

          <div ref={screen} className={`rec-screen ${mode === "pick" ? "pick" : ""}`} tabIndex={0}
               onKeyDown={onKey} onPaste={onPaste}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={img} alt="Page en direct" draggable={false} style={{ display: hasFrame ? "block" : "none" }}
                 onMouseMove={onMove} onClick={onClick} onDoubleClick={onDoubleClick} onWheel={onWheel}
                 onContextMenu={(e) => e.preventDefault()} />
            {!hasFrame && (
              <div className="rec-empty">
                {status === "starting" ? "Le worker ouvre la page…" :
                  status === "closed" ? "Session fermée. Cliquez « Ouvrir » pour recommencer." :
                    "Entrez l'URL du site et cliquez « Ouvrir ». La page s'affiche ici et vous l'utilisez comme d'habitude."}
              </div>
            )}

            {menu && (
              <div className="rec-menu" style={{ left: menu.left, top: menu.top }} onClick={(e) => e.stopPropagation()}>
                <div className="small"><strong>{menu.el.description}</strong></div>
                <div className="small muted mono" style={{ margin: "4px 0 8px", wordBreak: "break-all" }}>
                  {menu.el.selector} <span className="muted">({menu.el.reason})</span>
                </div>

                {(menu.el.isSelect && menu.el.options) ? (
                  <div className="stack" style={{ gap: 2, maxHeight: 260, overflow: "auto" }}>
                    <span className="small muted">Choisir une option :</span>
                    {menu.el.options.map((o) => (
                      <button key={o.value + o.label} className="sm ghost" onClick={() => chooseOption(o)}>{o.label || o.value}</button>
                    ))}
                  </div>
                ) : menu.kind === "pick" && (
                  <div className="stack" style={{ gap: 4 }}>
                    {menu.el.isTextField ? (
                      <>
                        {menu.el.isPassword ? (
                          <>
                            <label className="field"><span>Variable (le mot de passe n'est jamais enregistré)</span>
                              <input className="mono" value={varName} onChange={(e) => setVarName(e.target.value)} />
                            </label>
                            <label className="field"><span>Mot de passe pour cette session seulement</span>
                              <input type="password" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
                            </label>
                          </>
                        ) : (
                          <label className="field"><span>Texte à saisir (ou {"{{variable}}"})</span>
                            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus
                                   onKeyDown={(e) => e.key === "Enter" && pickAction("type")} />
                          </label>
                        )}
                        <button className="primary" onClick={() => pickAction("type")}>Saisir</button>
                      </>
                    ) : (
                      <button className="primary" onClick={() => pickAction("click")}>Cliquer</button>
                    )}
                    <button onClick={() => pickAction("extract")}>Extraire le texte</button>
                    {menu.el.table && (
                      <button onClick={() => pickAction("table")}>Extraire le tableau ({menu.el.table.rows} lignes)</button>
                    )}
                    <button onClick={() => pickAction("waitFor")}>Attendre cet élément</button>
                    <button onClick={() => pickAction("hover")}>Survoler</button>
                    {menu.el.isTextField && <button onClick={() => pickAction("click")}>Cliquer seulement</button>}
                  </div>
                )}
                <button className="sm ghost" style={{ marginTop: 6 }} onClick={() => setMenu(null)}>Annuler</button>
              </div>
            )}
          </div>
        </div>

        <aside className="card sticky">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Steps enregistrés ({steps.length})</h2>
            <span className="spacer" />
            {steps.length > 0 && <button className="sm" title="Alt+Z" onClick={undo}>Annuler le dernier</button>}
            {steps.length > 0 && <button className="sm" onClick={() => { if (confirm("Vider la liste ?")) setSteps([]); }}>Vider</button>}
          </div>
          <StepList steps={steps} onChange={setSteps} emptyHint={
            <>Cliquez des éléments en mode <strong>Sélectionner</strong>, ou cochez <strong>Enregistrer mes actions</strong> et utilisez le site.</>
          } />
          {Object.keys(variables).length > 0 && (
            <p className="help">
              Variables créées : {Object.keys(variables).map((v) => `{{${v}}}`).join(", ")}. Leur valeur se met dans le flow
              (onglet Variables) ou au lancement.
            </p>
          )}
          <div className="stack" style={{ marginTop: 12 }}>
            {flowId === "" ? (
              <>
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nom du flow" />
                <button className="primary" disabled={!steps.length || saving} onClick={save}>Créer le flow avec ces steps</button>
              </>
            ) : (
              <button className="primary" disabled={!steps.length || saving} onClick={save}>
                Ajouter ces steps à « {flows.find((f) => f.id === flowId)?.name} »
              </button>
            )}
          </div>
        </aside>
      </div>
      {toast.node}
    </EditorContext.Provider>
  );
}
