"use client";

import { useEffect, useRef } from "react";

/**
 * Effets d'interface :
 * - fond interactif : une grille de points qui s'illumine et s'écarte autour du curseur ;
 * - boutons « magnétiques » qui suivent légèrement le curseur ;
 * - cartes qui s'inclinent vers le curseur avec un halo de lumière.
 * Tout est coupé si l'utilisateur a demandé moins d'animations (prefers-reduced-motion).
 */
export default function Effects() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let raf = 0;
    const mouse = { x: -9999, y: -9999, tx: -9999, ty: -9999 };
    const GAP = 28;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      el.width = w * dpr;
      el.height = h * dpr;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      mouse.x += (mouse.tx - mouse.x) * 0.12;
      mouse.y += (mouse.ty - mouse.y) * 0.12;
      ctx.clearRect(0, 0, w, h);
      const R = 170;
      for (let y = GAP / 2; y < h; y += GAP) {
        for (let x = GAP / 2; x < w; x += GAP) {
          const dx = x - mouse.x;
          const dy = y - mouse.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          const k = Math.max(0, 1 - d / R);
          const push = k * k * 10;
          const px = x + (d ? (dx / d) * push : 0);
          const py = y + (d ? (dy / d) * push : 0);
          ctx.beginPath();
          ctx.fillStyle = k > 0 ? `rgba(36, 87, 214, ${0.12 + k * 0.55})` : "rgba(27, 34, 48, 0.09)";
          ctx.arc(px, py, 1.1 + k * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // On ne redessine que pendant que les points bougent (pas de calcul quand la souris est immobile).
      const moving = Math.abs(mouse.tx - mouse.x) > 0.3 || Math.abs(mouse.ty - mouse.y) > 0.3;
      raf = !reduce && moving ? requestAnimationFrame(draw) : 0;
    };
    const wake = () => {
      if (!raf && !reduce) raf = requestAnimationFrame(draw);
    };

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
    document.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return <canvas ref={canvas} className="fx-bg" aria-hidden="true" />;
}
