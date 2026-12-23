"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Effets d'interface :
 * - fond vivant : des points reliés qui dérivent doucement, attirés et éclairés par le curseur,
 *   avec une onde à chaque clic ;
 * - boutons « magnétiques » qui suivent légèrement le curseur ;
 * - cartes qui s'inclinent vers le curseur avec un halo de lumière.
 * Sur l'enregistreur et la page d'un run, le fond s'arrête : tout le processeur va au navigateur en direct.
 * Tout est coupé si l'utilisateur a demandé moins d'animations (prefers-reduced-motion).
 */
export default function Effects() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pathname = usePathname();
  const calm = useRef(false);
  calm.current = pathname.startsWith("/recorder") || /^\/runs\/\d+/.test(pathname);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-calm", calm.current);
    window.dispatchEvent(new Event("fx-calm"));
  }, [pathname]);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let raf = 0;
    let last = 0;
    const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999 };
    type P = { x: number; y: number; vx: number; vy: number; r: number; hue: number };
    let points: P[] = [];
    const waves: { x: number; y: number; t: number }[] = [];
    const LINK = 130;
    const R = 190;

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      el.width = w;
      el.height = h;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      const n = Math.round(Math.min(95, Math.max(35, (w * h) / 15000)));
      points = Array.from({ length: n }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25,
        r: 1 + Math.random() * 1.6, hue: Math.random(),
      }));
    };

    const frame = (now: number) => {
      raf = 0;
      if (document.hidden || calm.current || reduce) return;
      raf = requestAnimationFrame(frame);
      if (now - last < 1000 / 40) return; // 40 images/s suffisent pour un fond
      last = now;
      step();
    };

    const step = () => {
      mouse.x += (mouse.tx - mouse.x) * 0.15;
      mouse.y += (mouse.ty - mouse.y) * 0.15;
      ctx.clearRect(0, 0, w, h);
      for (let i = waves.length - 1; i >= 0; i--) {
        waves[i].t += 1;
        if (waves[i].t > 45) waves.splice(i, 1);
      }
      for (const p of points) {
        const dx = mouse.x - p.x;
        const dy = mouse.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < R && d > 1) {
          // attirés doucement vers le curseur, sans s'y coller
          const f = (1 - d / R) * 0.035;
          p.vx += (dx / d) * f - (dx / d) * (d < 60 ? 0.08 : 0);
          p.vy += (dy / d) * f - (dy / d) * (d < 60 ? 0.08 : 0);
        }
        for (const wv of waves) {
          const wx = p.x - wv.x;
          const wy = p.y - wv.y;
          const wd = Math.hypot(wx, wy);
          const ring = wv.t * 9;
          if (wd > 1 && Math.abs(wd - ring) < 26) {
            p.vx += (wx / wd) * 0.6;
            p.vy += (wy / wd) * 0.6;
          }
        }
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.vx += (Math.random() - 0.5) * 0.02;
        p.vy += (Math.random() - 0.5) * 0.02;
        p.x += p.vx + 0.05;
        p.y += p.vy;
        if (p.x < -20) p.x = w + 20; else if (p.x > w + 20) p.x = -20;
        if (p.y < -20) p.y = h + 20; else if (p.y > h + 20) p.y = -20;
      }
      // liens entre points proches, plus lumineux près du curseur
      for (let i = 0; i < points.length; i++) {
        const a = points[i];
        for (let j = i + 1; j < points.length; j++) {
          const b = points[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          if (Math.abs(dx) > LINK || Math.abs(dy) > LINK) continue;
          const d = Math.hypot(dx, dy);
          if (d > LINK) continue;
          const near = Math.max(0, 1 - Math.hypot((a.x + b.x) / 2 - mouse.x, (a.y + b.y) / 2 - mouse.y) / R);
          ctx.strokeStyle = `rgba(${Math.round(36 + near * 70)}, ${Math.round(87 - near * 10)}, ${Math.round(214 + near * 41)}, ${(1 - d / LINK) * (0.1 + near * 0.45)})`;
          ctx.lineWidth = 0.6 + near * 0.8;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      for (const p of points) {
        const k = Math.max(0, 1 - Math.hypot(p.x - mouse.x, p.y - mouse.y) / R);
        ctx.beginPath();
        ctx.fillStyle = p.hue > 0.5 ? `rgba(91, 75, 255, ${0.25 + k * 0.6})` : `rgba(36, 87, 214, ${0.22 + k * 0.6})`;
        ctx.arc(p.x, p.y, p.r + k * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const wv of waves) {
        ctx.beginPath();
        ctx.strokeStyle = `rgba(91, 75, 255, ${0.35 * (1 - wv.t / 45)})`;
        ctx.lineWidth = 2;
        ctx.arc(wv.x, wv.y, wv.t * 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const wake = () => {
      if (!raf && !reduce && !calm.current && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const draw = () => {
      // image fixe : moins d'animations demandées, ou page « calme »
      step();
      wake();
    };
    const onDown = (e: PointerEvent) => {
      if (reduce || calm.current) return;
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      waves.push({ x: e.clientX, y: e.clientY, t: 0 });
      if (waves.length > 4) waves.shift();
    };
    const onCalm = () => (calm.current ? (ctx.clearRect(0, 0, w, h), step()) : wake());

    const onMove = (e: PointerEvent) => {
      mouse.tx = e.clientX;
      mouse.ty = e.clientY;
      wake();
      document.documentElement.style.setProperty("--cx", `${e.clientX}px`);
      document.documentElement.style.setProperty("--cy", `${e.clientY}px`);
      if (reduce) return;

      // Bouton magnétique : il se décale vers le curseur
      const btn = (e.target as HTMLElement).closest<HTMLElement>("button, .btn, .start-card");
      document.querySelectorAll<HTMLElement>("[data-magnet]").forEach((b) => {
        if (b !== btn) {
          b.style.removeProperty("--mx");
          b.style.removeProperty("--my");
          b.removeAttribute("data-magnet");
        }
      });
      if (btn && !btn.closest(".rec-screen, .live-screen, .dock-screen")) {
        const r = btn.getBoundingClientRect();
        const strength = btn.classList.contains("start-card") ? 6 : 4;
        btn.setAttribute("data-magnet", "");
        btn.style.setProperty("--mx", `${((e.clientX - r.left) / r.width - 0.5) * strength}px`);
        btn.style.setProperty("--my", `${((e.clientY - r.top) / r.height - 0.5) * strength}px`);
      }

      // Carte inclinée + halo à la position du curseur
      const card = (e.target as HTMLElement).closest<HTMLElement>(".flow-card, .start-card, .summary");
      document.querySelectorAll<HTMLElement>("[data-tilt]").forEach((c) => {
        if (c !== card) {
          c.style.removeProperty("--rx");
          c.style.removeProperty("--ry");
          c.removeAttribute("data-tilt");
        }
      });
      if (card) {
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        card.setAttribute("data-tilt", "");
        card.style.setProperty("--rx", `${(0.5 - py) * 5}deg`);
        card.style.setProperty("--ry", `${(px - 0.5) * 7}deg`);
        card.style.setProperty("--lx", `${px * 100}%`);
        card.style.setProperty("--ly", `${py * 100}%`);
      }
    };
    const onLeave = () => {
      mouse.tx = -9999;
      mouse.ty = -9999;
      wake();
    };

    resize();
    draw();
    const onResize = () => {
      resize();
      draw();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("fx-calm", onCalm);
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("fx-calm", onCalm);
      document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={canvas} className="fx-bg" aria-hidden="true" />;
}
