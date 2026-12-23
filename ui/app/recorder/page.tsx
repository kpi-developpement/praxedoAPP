"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Crosshair, Lock, Pause, Play, RotateCw, Trash2, X } from "lucide-react";

import ClickShot from "@/components/ClickShot";
import { EditorContext } from "@/components/EditorContext";
import StepList from "@/components/StepList";
import { useToast } from "@/components/useToast";
import { api, recorderSocketUrl } from "@/lib/api";
import { cleanUrl, isRiskyStep, isSecretName } from "@/lib/secrets";
import { newStep, previewTemplate, sentence } from "@/lib/steps";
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
type Insert = { kind: "after" | "replace"; index: number };
type Prep = { state: "running" | "ok" | "failed"; total: number; done: number; current?: string; error?: string | null };
const AUTO_KEEP = "praxedo.autoKeep";
type Dialog = { kind: string; message: string; default: string };
const SHORTCUTS = ["s", "r", "z", "enter", "backspace"];
const SHOT_W = 400;
const SHOT_H = 240;

/** Découpe l'image actuelle de la page autour du clic (ce que l'utilisateur voyait juste avant de cliquer).
 *  Les champs mot de passe sont déjà illisibles dans cette image (masqués par le worker). */
function cropAround(img: HTMLImageElement, x: number, y: number): { shot: string; point: { x: number; y: number; w: number; h: number } } | null {
  if (!img.naturalWidth) return null;
  const sx = Math.min(Math.max(0, x - SHOT_W / 2), Math.max(0, img.naturalWidth - SHOT_W));
  const sy = Math.min(Math.max(0, y - SHOT_H / 2), Math.max(0, img.naturalHeight - SHOT_H));
  const w = Math.min(SHOT_W, img.naturalWidth);
  const h = Math.min(SHOT_H, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  const data = canvas.toDataURL("image/jpeg", 0.62).split(",")[1];
  return { shot: data, point: { x: x - sx, y: y - sy, w, h } };
}

function copyText(text: string): boolean {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).catch(() => undefined);
    return true;
  }
  // Serveur en http (ex : http://10.10.10.25) : l'API du presse-papiers n'existe pas, on passe par une zone de texte.
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}

export default function RecorderPage() {
  const router = useRouter();
  const toast = useToast();
  const [flows, setFlows] = useState<Flow[]>([]);
  const [flowId, setFlowId] = useState<number | "">("");
  const [url, setUrl] = useState("");
  const [startUrl, setStartUrl] = useState("");
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState<"idle" | "starting" | "live" | "closed">("idle");
  const [hasFrame, setHasFrame] = useState(false);
  const [mode, setMode] = useState<Mode>("navigate");
  const [record, setRecord] = useState(true);
  const [steps, setSteps] = useState<Step[]>([]);
  const [detailed, setDetailed] = useState(false);
  const [variables, setVariables] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<{ el: Picked; left: number; top: number; kind: "pick" | "select" } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogText, setDialogText] = useState("");
  const [typed, setTyped] = useState("");
  const [varName, setVarName] = useState("");
  const [newName, setNewName] = useState("Flow enregistré");
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Step[]>([]);
  const [autoKeep, setAutoKeep] = useState(false);
  const [insert, setInsert] = useState<Insert | null>(null);
  const [prep, setPrep] = useState<Prep | null>(null);
  const [secretTyped, setSecretTyped] = useState<Record<string, string>>({});
  const order = useRef(new Map<string, number>());
  const latestRef = useRef<Step | null>(null);
  const keepWithSecretRef = useRef<(st: Step) => void>(() => undefined);
  const arrivals = useRef(0);
  const autoKeepRef = useRef(false);
  autoKeepRef.current = autoKeep;
  const [flash, setFlash] = useState<{ x: number; y: number; n: number } | null>(null);

  const ws = useRef<WebSocket | null>(null);
  const session = useRef<string | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const editingAddress = useRef(false);
  const frameSize = useRef({ w: 1280, h: 800 });
  const lastMove = useRef(0);
  const seq = useRef(0);
  const press = useRef<{ x: number; y: number; cx: number; cy: number; seq: number; button: string; count: number } | null>(null);
  const shots = useRef(new Map<number, { shot: string; point: { x: number; y: number; w: number; h: number } }>());
  const wheel = useRef<{ dx: number; dy: number; timer: ReturnType<typeof setTimeout> | null }>({ dx: 0, dy: 0, timer: null });

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const fromQuery = q.get("flowId");
    if (fromQuery) setFlowId(Number(fromQuery));
    // Ajouter / refaire un step au milieu d'un flow (depuis l'éditeur)
    if (fromQuery && (q.get("after") !== null || q.get("replace") !== null)) {
      const kind = q.get("replace") !== null ? "replace" : "after";
      setInsert({ kind, index: Number(q.get(kind)) });
    }
    setAutoKeep(localStorage.getItem(AUTO_KEEP) === "1");
    api.flows().then(setFlows).catch(() => undefined);
    return () => {
      ws.current?.close();
    };
  }, []);

  useEffect(() => {
    const flow = flows.find((f) => f.id === flowId);
    if (flow?.definition.startUrl && !url) {
      const vars = Object.fromEntries(Object.entries(flow.definition.variables ?? {}).map(([k, v]) => [k, String(v)]));
      setUrl(cleanUrl(previewTemplate(flow.definition.startUrl, vars)).replace(/\{\{[^}]+\}\}/g, ""));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowId, flows]);

  const send = useCallback((msg: Record<string, unknown>) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  /** La page du worker prend la taille exacte de l'écran : image nette, sans bandes, comme une vraie fenêtre. */
  const viewportOf = useCallback(() => {
    const el = screen.current;
    if (!el) return { width: 1280, height: 800 };
    const width = Math.round(el.clientWidth);
    const height = Math.round(Math.min(width * 0.66, Math.max(420, window.innerHeight - el.getBoundingClientRect().top - 24)));
    return { width, height };
  }, []);

  useEffect(() => {
    if (status !== "live" || !screen.current) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const obs = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => send({ type: "viewport", ...viewportOf() }), 250);
    });
    obs.observe(screen.current);
    return () => { obs.disconnect(); if (timer) clearTimeout(timer); };
  }, [status, send, viewportOf]);

  const addStep = useCallback((step: Step) => {
    order.current.set(step.id, ++arrivals.current);
    setSteps((s) => [...s, step]);
  }, []);

  /** Garde une action : elle prend sa place dans l'ordre où elle a été faite, même si on confirme dans le désordre. */
  const keep = useCallback((step: Step) => {
    setPending((p) => p.filter((x) => x.id !== step.id));
    setSteps((list) => {
      if (list.some((x) => x.id === step.id)) return list;
      const n = order.current.get(step.id) ?? Number.MAX_SAFE_INTEGER;
      const at = list.findIndex((x) => (order.current.get(x.id) ?? -1) > n);
      return at < 0 ? [...list, step] : [...list.slice(0, at), step, ...list.slice(at)];
    });
  }, []);
  const ignore = useCallback((step: Step) => setPending((p) => p.filter((x) => x.id !== step.id)), []);

  const onStep = useCallback((raw: Step & { seq?: number }) => {
    const { seq: n, ...step } = raw;
    const shot = n !== undefined ? shots.current.get(n) : undefined;
    if (shot) step.ref = { ...(step.ref ?? {}), clickShot: shot.shot, clickPoint: shot.point };
    order.current.set(step.id, ++arrivals.current);
    // Le site a déjà réagi à l'action ; ici on demande seulement s'il faut la garder comme step.
    if (autoKeepRef.current) keep(step);
    else setPending((p) => [...p, step]);
  }, [keep]);
  const toggleAutoKeep = (v: boolean) => {
    setAutoKeep(v);
    localStorage.setItem(AUTO_KEEP, v ? "1" : "0");
    if (v) pending.forEach(keep);
  };

  const varOf = (st: Step) => /^\{\{([^}]+)\}\}$/.exec(st.value ?? "")?.[1];
  const isPasswordStep = (st: Step) => st.type === "type" && !!varOf(st) && isSecretName(varOf(st)!);
  const keepWithSecret = (st: Step) => {
    const name = varOf(st);
    if (name && isPasswordStep(st) && secretTyped[name]) setVariables((v) => ({ ...v, [name]: secretTyped[name] }));
    keep(st);
  };

  const start = async (replayUntil?: number) => {
    if (!url && replayUntil === undefined) return;
    ws.current?.close();
    setStatus("starting");
    setHasFrame(false);
    setMenu(null);
    setPrep(null);
    try {
      const s = await api.startRecorder(cleanUrl(url), flowId === "" ? undefined : flowId, replayUntil);
      session.current = s.id;
      const socket = new WebSocket(recorderSocketUrl(s.id, s.key));
      ws.current = socket;
      socket.onopen = () => {
        setStatus("live");
        setStartUrl((u) => u || url);
        setAddress(url);
        socket.send(JSON.stringify({ type: "viewport", ...viewportOf() }));
        socket.send(JSON.stringify({ type: "mode", mode, record }));
        screen.current?.focus();
      };
      socket.onclose = () => setStatus((st) => (st === "live" || st === "starting" ? "closed" : st));
      socket.onerror = () => toast.show("Connexion au worker impossible (vérifiez le port du worker, 1236 par défaut).", true);
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === "frame") {
          // L'image va directement dans la balise (pas de re-rendu React à chaque image : flux plus fluide).
          frameSize.current = { w: msg.width, h: msg.height };
          if (img.current) img.current.src = `data:image/jpeg;base64,${msg.data}`;
          setHasFrame(true);
        }
        else if (msg.type === "url" || msg.type === "ready") { if (!editingAddress.current) setAddress(msg.url); }
        else if (msg.type === "title") { setTitle(msg.title || ""); if (!editingAddress.current) setAddress(msg.url); }
        else if (msg.type === "cursor") { if (img.current) img.current.style.cursor = msg.cursor; }
        else if (msg.type === "step") onStep(msg.step);
        else if (msg.type === "stepUpdate") {
          // le clic a ouvert la fenêtre « choisir un fichier » : ce step devient « Envoyer un fichier »
          const upd = (list: Step[]) => list.map((x) => (x.id === msg.id ? { ...x, ...msg.step, ref: x.ref ?? msg.step.ref } : x));
          setPending(upd);
          setSteps(upd);
        }
        else if (msg.type === "prep") onPrep(msg);
        else if (msg.type === "variable") setVariables((v) => ({ [msg.name]: v[msg.name] ?? "", ...v }));
        else if (msg.type === "picked" || msg.type === "selectOptions") openMenu(msg.element, msg.x, msg.y, msg.type === "picked" ? "pick" : "select");
        else if (msg.type === "tested") toast.show(`${msg.selector} : ${msg.count} élément(s) sur la page`, msg.count !== 1);
        else if (msg.type === "clipboard") toast.show(msg.text ? (copyText(msg.text) ? "Texte copié" : "Copie refusée par le navigateur") : "Rien de sélectionné");
        else if (msg.type === "dialog") { setDialog(msg); setDialogText(msg.default || ""); }
        else if (msg.type === "info") toast.show(msg.message);
        else if (msg.type === "error") toast.show(`Erreur : ${msg.message}`, true);
      };
    } catch (e) {
      setStatus("idle");
      toast.show((e as Error).message, true);
    }
  };

  const onPrep = (msg: { state: string; total?: number; stepId?: string; status?: string; done?: number; ok?: boolean; error?: string | null }) => {
    if (msg.state === "start") setPrep({ state: "running", total: msg.total ?? 0, done: 0 });
    else if (msg.state === "step") setPrep((p) => p && { ...p, current: msg.status === "running" ? msg.stepId : p.current, done: msg.done ?? p.done });
    else if (msg.state === "done") {
      setPrep((p) => ({ total: p?.total ?? 0, done: msg.ok ? p?.total ?? 0 : p?.done ?? 0, current: p?.current, state: msg.ok ? "ok" : "failed", error: msg.error }));
      if (msg.ok) setTimeout(() => setPrep((p) => (p?.state === "ok" ? null : p)), 3000);
      screen.current?.focus();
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
    const scale = box ? box.width / frameSize.current.w : 1;
    setTyped(el.isPassword ? "" : el.value || "");
    setVarName(el.isPassword ? "motDePasse" : "");
    setMenu({ el, kind, left: Math.max(4, Math.min(x * scale + 8, (box?.width ?? 600) - 310)), top: Math.max(4, Math.min(y * scale + 8, (box?.height ?? 400) - 40)) });
  };

  const changeMode = (m: Mode, r: boolean) => {
    setMode(m);
    setRecord(r);
    setMenu(null);
    send({ type: "mode", mode: m, record: r });
    screen.current?.focus();
  };

  const undo = useCallback(() => setSteps((s) => s.slice(0, -1)), []);
  const removeAt = (i: number) => setSteps((s) => s.filter((_, j) => j !== i));

  // Raccourcis : Alt+S choisir un élément, Alt+R pause / reprise de l'enregistrement, Alt+Z annuler la dernière action
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const k = e.key.toLowerCase();
      if (!SHORTCUTS.includes(k)) return;
      e.preventDefault();
      if (k === "s") changeMode(mode === "pick" ? "navigate" : "pick", mode === "pick" ? record : record);
      if (k === "r") changeMode("navigate", !record);
      if (k === "z") undo();
      if (k === "enter" && latestRef.current) keepWithSecretRef.current(latestRef.current);
      if (k === "backspace" && latestRef.current) ignore(latestRef.current);
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record, mode, undo]);

  // ---- souris et clavier vers la page du worker (coordonnées de la page, pas de l'écran)
  const point = (e: { clientX: number; clientY: number }) => {
    const box = img.current!.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - box.left) / box.width) * frameSize.current.w),
      y: Math.round(((e.clientY - box.top) / box.height) * frameSize.current.h),
    };
  };
  const buttonOf = (b: number) => (b === 2 ? "right" : b === 1 ? "middle" : "left");

  const onPointerDown = (e: React.PointerEvent) => {
    screen.current?.focus();
    if (menu) { setMenu(null); return; }
    if (status !== "live" || e.button > 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    const n = ++seq.current;
    const count = Math.max(1, Math.min(3, e.detail || 1));
    press.current = { ...p, cx: e.clientX, cy: e.clientY, seq: n, button: buttonOf(e.button), count };
    if (e.button === 0 && count === 1 && mode === "navigate" && record && img.current) {
      const shot = cropAround(img.current, p.x, p.y);
      if (shot) shots.current.set(n, shot);
    }
    const box = img.current?.getBoundingClientRect();
    if (box && e.button === 0) setFlash({ x: e.clientX - box.left, y: e.clientY - box.top, n });
    send({ type: "down", ...p, button: buttonOf(e.button), count, seq: n });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (status !== "live" || menu) return;
    const now = performance.now();
    if (now - lastMove.current < (press.current ? 16 : 33)) return;
    lastMove.current = now;
    send({ type: "move", ...point(e) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const pr = press.current;
    press.current = null;
    if (!pr || status !== "live") return;
    const moved = Math.hypot(e.clientX - pr.cx, e.clientY - pr.cy);
    send({ type: "up", ...point(e), button: pr.button, count: pr.count, click: moved < 6, seq: pr.seq });
    if (shots.current.size > 200) shots.current.delete(shots.current.keys().next().value as number);
  };
  const onWheel = (e: React.WheelEvent) => {
    // On regroupe les petits mouvements de molette (défilement fluide sans inonder le worker).
    wheel.current.dx += e.deltaX;
    wheel.current.dy += e.deltaY;
    if (wheel.current.timer) return;
    wheel.current.timer = setTimeout(() => {
      send({ type: "wheel", dx: Math.round(wheel.current.dx), dy: Math.round(wheel.current.dy) });
      wheel.current = { dx: 0, dy: 0, timer: null };
    }, 30);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (status !== "live" || menu || dialog) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "v") return; // laissé à onPaste
    if (e.altKey && SHORTCUTS.includes(k)) return; // raccourcis de l'enregistreur
    e.preventDefault();
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;
    if ((e.ctrlKey || e.metaKey) && k === "c") { send({ type: "copy" }); return; }
    if (e.altKey && e.key === "ArrowLeft") { send({ type: "back" }); return; }
    if (e.altKey && e.key === "ArrowRight") { send({ type: "forward" }); return; }
    if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && k === "r")) { send({ type: "reload" }); return; }
    const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.metaKey && "Meta", e.shiftKey && e.key.length > 1 && "Shift"].filter(Boolean);
    send({ type: "key", key: mods.length && (e.key.length === 1 || mods.length > 1 || !e.shiftKey) ? `${mods.join("+")}+${e.key}` : e.key });
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    send({ type: "text", text: e.clipboardData.getData("text") });
  };
  const go = () => {
    editingAddress.current = false;
    let target = address.trim();
    if (!target) return;
    if (!/^https?:\/\//i.test(target)) target = `https://${target}`;
    setAddress(target);
    send({ type: "goto", url: target });
    screen.current?.focus();
  };
  const answerDialog = (accept: boolean) => {
    send({ type: "dialog", accept, text: dialogText });
    setDialog(null);
    screen.current?.focus();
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
      const secretNames = Object.keys(variables).filter((k) => isSecretName(k));
      if (flowId === "") {
        target = await api.createFlow(newName.trim() || "Flow enregistré", {
          startUrl: cleanUrl(startUrl || url),
          steps,
          errorRules: [],
          variables: definitionVariables(),
          secrets: secretNames,
          settings: { defaultDelayMs: 500, stepTimeoutMs: 10000, screenshotOnError: true, notifyOnFailure: true },
        });
      } else {
        const flow = await api.flow(flowId);
        const base = flow.definition.steps ?? [];
        const merged = insert
          ? insert.kind === "after"
            ? [...base.slice(0, insert.index + 1), ...steps, ...base.slice(insert.index + 1)]
            : [...base.slice(0, insert.index), ...steps, ...base.slice(insert.index + 1)]
          : [...base, ...steps];
        // Un mot de passe tapé ici remplace l'ancien ; sinon on garde celui du flow.
        const vars: Record<string, string> = { ...definitionVariables(), ...(flow.definition.variables ?? {}) };
        for (const [k, v] of Object.entries(variables)) if (v) vars[k] = v;
        target = await api.saveFlow({
          ...flow,
          definition: {
            ...flow.definition,
            startUrl: cleanUrl(flow.definition.startUrl || startUrl || url),
            steps: merged,
            variables: vars,
            secrets: Array.from(new Set([...(flow.definition.secrets ?? []), ...secretNames])),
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
  const latest = pending.length ? pending[pending.length - 1] : null;
  latestRef.current = latest;
  keepWithSecretRef.current = keepWithSecret;
  const insertFlow = flowId === "" ? undefined : flows.find((f) => f.id === flowId);
  const insertSteps = insertFlow?.definition.steps ?? [];
  const replayCount = insert ? Math.max(0, Math.min(insertSteps.length, insert.kind === "after" ? insert.index + 1 : insert.index)) : 0;
  const prepStep = prep?.current ? insertSteps.find((st) => st.id === prep.current) : undefined;
  const secure = address.startsWith("https://");

  return (
    <EditorContext.Provider value={editorApi}>
      <div className="page-head">
        <h1>Enregistreur</h1>
        <span className="small muted">Utilisez le site comme dans Chrome : chaque action devient un step, avec l&apos;image de l&apos;endroit cliqué.</span>
      </div>

      {!live && insert && insertFlow && (
        <div className="card rec-start insert-panel" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: "0 0 4px" }}>
            {insert.kind === "after"
              ? insert.index < 0 ? `Ajouter des steps au début de « ${insertFlow.name} »`
                : `Ajouter des steps après le step ${insert.index + 1}${insertSteps[insert.index] ? ` « ${sentence(insertSteps[insert.index])} »` : ""}`
              : `Refaire le step ${insert.index + 1}${insertSteps[insert.index] ? ` « ${sentence(insertSteps[insert.index])} »` : ""}`}
          </h2>
          {replayCount > 0 ? (
            <>
              <p className="help" style={{ marginTop: 4 }}>
                Pour arriver au bon endroit, le navigateur refait d&apos;abord {replayCount === 1 ? "le step" : `les ${replayCount} steps`} d&apos;avant,
                pour de vrai sur le site, avec le mot de passe du flow. Ensuite vous avez la main.
              </p>
              <ol className="replay-list">
                {insertSteps.slice(0, replayCount).map((st, i) => (
                  <li key={st.id} className={isRiskyStep(st) ? "risky" : ""}>
                    <span className="replay-n">{i + 1}</span>{sentence(st)}
                    {isRiskyStep(st) && <span className="badge warn"><AlertTriangle size={12} /> fait une vraie action sur le site</span>}
                  </li>
                ))}
              </ol>
              <div className="row" style={{ marginTop: 10 }}>
                <button className="primary" disabled={status === "starting"} onClick={() => start(replayCount)}>
                  {status === "starting" ? "Ouverture…" : `Refaire ${replayCount === 1 ? "ce step" : `ces ${replayCount} steps`} et ouvrir`}
                </button>
                <button disabled={status === "starting" || !url} onClick={() => start()}>Ouvrir la page de départ sans rien refaire</button>
              </div>
            </>
          ) : (
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" disabled={status === "starting" || !url} onClick={() => start()}>Ouvrir la page de départ</button>
            </div>
          )}
        </div>
      )}

      {!live && !insert && (
        <div className="card rec-start" style={{ marginBottom: 16 }}>
          <div className="row">
            <select value={flowId} onChange={(e) => setFlowId(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">Nouveau flow</option>
              {flows.map((f) => <option key={f.id} value={f.id}>Ajouter à : {f.name}</option>)}
            </select>
            <input className="mono" style={{ flex: 1, minWidth: 260 }} placeholder="https://eu5.praxedo.com/..." value={url}
                   onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
            <button className="primary" onClick={() => start()} disabled={!url || status === "starting"}>
              {status === "starting" ? "Ouverture…" : status === "closed" ? "Rouvrir" : "Ouvrir le site"}
            </button>
          </div>
          {flowId !== "" && (
            <p className="help" style={{ marginBottom: 0 }}>
              La session (cookies) du flow est réutilisée : si le flow s&apos;est déjà connecté, vous êtes connecté ici aussi.
            </p>
          )}
        </div>
      )}

      <div className="rec-grid">
        <div className="browser">
          <div className="browser-tabs">
            <div className="browser-tab">
              <span className={`tab-dot ${live ? "on" : ""}`} />
              <span className="ellipsis">{title || (live ? address : "Nouvel onglet")}</span>
              {live && <button className="icon ghost xs" title="Fermer la session" onClick={stop}><X size={13} /></button>}
            </div>
            <span className="spacer" />
            {live && (
              <button className={`rec-chip ${record && mode === "navigate" ? "on" : ""}`} title="Alt+R"
                      onClick={() => changeMode("navigate", !record)}>
                {record ? <><span className="rec-dot" />Enregistrement</> : <><Pause size={13} />En pause</>}
              </button>
            )}
          </div>
          <div className="browser-bar">
            <button className="icon ghost" disabled={!live} title="Retour (Alt+←)" onClick={() => send({ type: "back" })}><ArrowLeft size={16} /></button>
            <button className="icon ghost" disabled={!live} title="Suivant (Alt+→)" onClick={() => send({ type: "forward" })}><ArrowRight size={16} /></button>
            <button className="icon ghost" disabled={!live} title="Actualiser (F5)" onClick={() => send({ type: "reload" })}><RotateCw size={15} /></button>
            <div className="omnibox">
              {secure && <Lock size={12} />}
              <input value={address} disabled={!live} spellCheck={false}
                     onFocus={(e) => { editingAddress.current = true; e.target.select(); }}
                     onBlur={() => { editingAddress.current = false; }}
                     onChange={(e) => setAddress(e.target.value)}
                     onKeyDown={(e) => { if (e.key === "Enter") go(); if (e.key === "Escape") { editingAddress.current = false; screen.current?.focus(); } }} />
            </div>
            <button className={`icon ghost ${mode === "pick" ? "active" : ""}`} disabled={!live}
                    title="Choisir un élément pour l'extraire, l'attendre… (Alt+S)"
                    onClick={() => changeMode(mode === "pick" ? "navigate" : "pick", record)}>
              <Crosshair size={16} />
            </button>
            {!record && live && <button className="icon ghost" title="Reprendre l'enregistrement" onClick={() => changeMode("navigate", true)}><Play size={15} /></button>}
          </div>

          <div ref={screen} className={`rec-screen ${mode === "pick" ? "pick" : ""}`} tabIndex={0}
               onKeyDown={onKey} onPaste={onPaste}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={img} alt="Page en direct" draggable={false} style={{ display: hasFrame ? "block" : "none" }}
                 onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
                 onWheel={onWheel} onContextMenu={(e) => e.preventDefault()} />
            {flash && <span key={flash.n} className="click-ripple" style={{ left: flash.x, top: flash.y }} onAnimationEnd={() => setFlash(null)} />}
            {!hasFrame && (
              <div className="rec-empty">
                {status === "starting" ? <><span className="spinner" />Le worker ouvre la page…</> :
                  status === "closed" ? "Session fermée. Cliquez « Rouvrir » pour recommencer." :
                    insert ? "Choisissez en haut : refaire les steps d'avant pour arriver au bon endroit, ou ouvrir la page de départ."
                      : "Entrez l'adresse du site et cliquez « Ouvrir le site ». Vous l'utilisez ici comme dans Chrome."}
              </div>
            )}
            {prep?.state === "running" && (
              <div className="prep-overlay">
                <div className="prep-card">
                  <span className="spinner" />
                  <strong>Le navigateur refait les steps d&apos;avant… {Math.min(prep.done + 1, prep.total)}/{prep.total}</strong>
                  {prepStep && <span className="small muted">{sentence(prepStep)}</span>}
                  <span className="prep-bar"><span style={{ width: `${prep.total ? (prep.done / prep.total) * 100 : 0}%` }} /></span>
                </div>
              </div>
            )}
            {prep?.state === "ok" && <div className="prep-note ok"><Check size={14} /> Vous êtes à l&apos;endroit voulu du flow. À vous.</div>}
            {prep?.state === "failed" && (
              <div className="prep-note failed">
                <AlertTriangle size={14} />
                <span>Le step {prep.done + 1} n&apos;a pas marché{prep.error ? ` : ${prep.error}` : ""}. Le navigateur est resté sur cette page : continuez à la main.</span>
                <button className="icon ghost xs" onClick={() => setPrep(null)}><X size={13} /></button>
              </div>
            )}
            {latest && prep?.state !== "running" && (
              <div className="confirm-pop" key={latest.id} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                {(latest.ref?.clickShot || latest.ref?.shot) && <ClickShot refInfo={latest.ref} size="sm" />}
                <div className="confirm-text">
                  <span className="small muted">Enregistrer comme step ?{pending.length > 1 ? ` (+${pending.length - 1} en attente)` : ""}</span>
                  <strong>{sentence(latest)}</strong>
                  {isPasswordStep(latest) && (
                    <input type="password" className="confirm-secret" autoComplete="new-password"
                           placeholder="Mot de passe pour les runs (gardé chiffré, optionnel)"
                           value={secretTyped[varOf(latest)!] ?? ""}
                           onChange={(e) => setSecretTyped((v) => ({ ...v, [varOf(latest)!]: e.target.value }))}
                           onKeyDown={(e) => { if (e.key === "Enter") keepWithSecret(latest); }} />
                  )}
                </div>
                <button className="primary sm" title="Alt+Entrée" onClick={() => { keepWithSecret(latest); screen.current?.focus(); }}><Check size={14} /> Garder</button>
                <button className="sm ghost" title="Alt+Retour arrière" onClick={() => { ignore(latest); screen.current?.focus(); }}>Ignorer</button>
              </div>
            )}
            {mode === "pick" && live && <div className="pick-banner">Choisir un élément : cliquez ce que vous voulez extraire, attendre ou survoler. <kbd>Alt</kbd>+<kbd>S</kbd> pour revenir.</div>}

            {dialog && (
              <div className="rec-dialog-back">
                <div className="rec-dialog">
                  <div className="small muted">Le site affiche :</div>
                  <p>{dialog.message}</p>
                  {dialog.kind === "prompt" && <input value={dialogText} onChange={(e) => setDialogText(e.target.value)} autoFocus />}
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    {dialog.kind !== "alert" && <button onClick={() => answerDialog(false)}>Annuler</button>}
                    <button className="primary" autoFocus onClick={() => answerDialog(true)}>OK</button>
                  </div>
                </div>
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

        <aside className="card sticky rec-side">
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Steps gardés ({steps.length})</h2>
            <span className="spacer" />
            {steps.length > 0 && <button className="sm ghost" onClick={() => setDetailed(!detailed)}>{detailed ? "Vue images" : "Modifier"}</button>}
            {steps.length > 0 && <button className="sm ghost" title="Alt+Z" onClick={undo}>Annuler</button>}
            {steps.length > 0 && <button className="sm ghost" onClick={() => { if (confirm("Vider la liste ?")) setSteps([]); }}>Vider</button>}
          </div>
          <label className="check small" style={{ marginBottom: 8 }}>
            <input type="checkbox" checked={autoKeep} onChange={(e) => toggleAutoKeep(e.target.checked)} />
            Garder chaque action sans demander
          </label>
          {pending.length > 0 && (
            <div className="pending-box">
              <div className="row" style={{ marginBottom: 6 }}>
                <strong className="small">À confirmer ({pending.length})</strong>
                <span className="spacer" />
                <button className="sm ghost" onClick={() => pending.forEach(keepWithSecret)}>Tout garder</button>
                <button className="sm ghost" onClick={() => setPending([])}>Tout ignorer</button>
              </div>
              <ol className="action-list">
                {pending.map((st) => (
                  <li key={st.id} className="action-card pending">
                    <span className="action-num">?</span>
                    {(st.ref?.clickShot || st.ref?.shot) ? <ClickShot refInfo={st.ref} size="md" /> : <span className="click-shot md empty" />}
                    <span className="action-text"><span>{sentence(st)}</span></span>
                    <span className="stack" style={{ gap: 4 }}>
                      <button className="icon ghost" title="Garder" onClick={() => keepWithSecret(st)}><Check size={15} /></button>
                      <button className="icon ghost danger" title="Ignorer" onClick={() => ignore(st)}><X size={15} /></button>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {detailed ? (
            <StepList steps={steps} onChange={setSteps} emptyHint={<>Aucun step gardé pour l&apos;instant.</>} />
          ) : steps.length === 0 ? (
            <div className="rec-hint">
              <strong>Utilisez le site normalement.</strong>
              <span>Après chaque clic, saisie ou choix dans une liste, l&apos;app vous demande « Enregistrer comme step ? », avec l&apos;image de l&apos;endroit exact. Le site, lui, réagit normalement.</span>
              <span className="small muted">Les mots de passe ne sont jamais enregistrés : ils deviennent une variable.</span>
            </div>
          ) : (
            <ol className="action-list">
              {steps.map((st, i) => (
                <li key={st.id} className="action-card">
                  <span className="action-num">{i + 1}</span>
                  {(st.ref?.clickShot || st.ref?.shot) ? <ClickShot refInfo={st.ref} size="md" /> : <span className="click-shot md empty" />}
                  <span className="action-text">
                    <span>{sentence(st)}</span>
                    {(st.delayBeforeMs ?? 0) > 0 && <span className="small muted">après {(st.delayBeforeMs! / 1000).toLocaleString("fr-FR")} s</span>}
                  </span>
                  <button className="icon ghost danger" title="Supprimer cette action" onClick={() => removeAt(i)}><Trash2 size={15} /></button>
                </li>
              ))}
            </ol>
          )}
          {Object.keys(variables).length > 0 && (
            <p className="help">
              Variables créées : {Object.keys(variables).map((v) => `{{${v}}}`).join(", ")}. Leur valeur se met dans le flow
              (onglet Variables) ou au lancement.
            </p>
          )}
          <div className="stack" style={{ marginTop: 12 }}>
            {insert ? (
              <button className="primary" disabled={!steps.length || saving} onClick={save}>
                {insert.kind === "replace" ? `Remplacer le step ${insert.index + 1} par ces steps`
                  : insert.index < 0 ? "Insérer ces steps au début" : `Insérer ces steps après le step ${insert.index + 1}`}
              </button>
            ) : flowId === "" ? (
              <>
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nom du flow" />
                <button className="primary" disabled={!steps.length || saving} onClick={save}>Créer le flow avec ces actions</button>
              </>
            ) : (
              <button className="primary" disabled={!steps.length || saving} onClick={save}>
                Ajouter ces actions à « {flows.find((f) => f.id === flowId)?.name} »
              </button>
            )}
          </div>
        </aside>
      </div>
      {toast.node}
    </EditorContext.Provider>
  );
}
