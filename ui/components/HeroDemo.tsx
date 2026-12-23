"use client";

import { gsap } from "gsap";
import { useEffect, useRef } from "react";

/**
 * Petit film en boucle sur l'accueil : on voit un utilisateur se connecter sur un site,
 * et chaque action apparaître à droite avec l'image de l'endroit cliqué. C'est exactement ce que fait l'enregistreur.
 * Il ne tourne que lorsqu'il est visible, et reste figé si moins d'animations est demandé.
 */
export default function HeroDemo() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = gsap.utils.selector(el);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const typed = q(".hd-typed")[0] as HTMLElement;
    const word = "demo";

    if (reduce) {
      typed.textContent = word;
      gsap.set(q(".hd-dots, .hd-ok, .hd-step"), { autoAlpha: 1 });
      gsap.set(q(".hd-cursor"), { autoAlpha: 0 });
      return;
    }

    const at = (sel: string, dx = 0.5, dy = 0.5) => {
      const box = el.querySelector(".hd-browser")!.getBoundingClientRect();
      const t = el.querySelector(sel)!.getBoundingClientRect();
      return { x: t.left - box.left + t.width * dx, y: t.top - box.top + t.height * dy };
    };
    const ripple = (sel: string) => {
      const p = at(sel, 0.3);
      return gsap.timeline()
        .set(q(".hd-ripple"), { x: p.x, y: p.y, scale: 0.2, autoAlpha: 1 })
        .to(q(".hd-ripple"), { scale: 1.6, autoAlpha: 0, duration: 0.5, ease: "power2.out" });
    };
    const stepIn = (i: number) => gsap.fromTo(q(".hd-step")[i], { autoAlpha: 0, x: 24, scale: 0.96 },
      { autoAlpha: 1, x: 0, scale: 1, duration: 0.55, ease: "back.out(1.6)" });

    const build = () => {
      const counter = { n: 0 };
      const tl = gsap.timeline({ repeat: -1, repeatDelay: 1.4, defaults: { ease: "power2.inOut" } });
      tl.call(() => { typed.textContent = ""; })
        .set(q(".hd-dots, .hd-ok, .hd-step"), { autoAlpha: 0 })
        .set(q(".hd-field"), { borderColor: "#d7dce5" })
        .set(q(".hd-cursor"), { x: () => at(".hd-page", 0.9).x, y: () => at(".hd-page", 0.5, 0.95).y, autoAlpha: 1 })
        .to(q(".hd-cursor"), { x: () => at(".f1 .hd-input", 0.3).x, y: () => at(".f1 .hd-input").y, duration: 0.9 })
        .add(ripple(".f1 .hd-input"))
        .set(q(".f1"), { borderColor: "#2457d6" }, "<")
        .add(stepIn(0), "<0.1")
        .to(counter, { n: word.length, duration: 0.6, ease: "none", onUpdate: () => {
          typed.textContent = word.slice(0, Math.round(counter.n));
        } }, "<0.2")
        .set(counter, { n: 0 })
        .to(q(".hd-cursor"), { x: () => at(".f2 .hd-input", 0.3).x, y: () => at(".f2 .hd-input").y, duration: 0.7 }, "+=0.2")
        .add(ripple(".f2 .hd-input"))
        .set(q(".f1"), { borderColor: "#d7dce5" }, "<")
        .set(q(".f2"), { borderColor: "#2457d6" }, "<")
        .to(q(".hd-dots"), { autoAlpha: 1, duration: 0.4 }, "<0.15")
        .add(stepIn(1), "<")
        .to(q(".hd-cursor"), { x: () => at(".hd-btn", 0.45).x, y: () => at(".hd-btn").y, duration: 0.7 }, "+=0.25")
        .to(q(".hd-btn"), { scale: 0.95, duration: 0.08, yoyo: true, repeat: 1, ease: "power1.inOut" })
        .add(ripple(".hd-btn"), "<")
        .set(q(".f2"), { borderColor: "#d7dce5" }, "<")
        .add(stepIn(2), "<0.1")
        .fromTo(q(".hd-ok"), { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: "power3.out" }, "<0.2")
        .to(q(".hd-cursor"), { x: "+=40", y: "+=30", duration: 0.8, ease: "power1.out" }, "<");
      return tl;
    };

    let tl: gsap.core.Timeline | null = null;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !document.hidden) {
        if (!tl) tl = build();
        tl.play();
      } else tl?.pause();
    }, { threshold: 0.25 });
    io.observe(el);
    return () => {
      io.disconnect();
      tl?.kill();
    };
  }, []);

  return (
    <div className="hero-demo" ref={root} aria-hidden="true">
      <div className="hd-browser">
        <div className="hd-bar">
          <span className="hd-dot" /><span className="hd-dot" /><span className="hd-dot" />
          <span className="hd-url">eu5.praxedo.com/login</span>
        </div>
        <div className="hd-page">
          <div className="hd-title">Connexion</div>
          <div className="hd-field f1"><span className="hd-label">Utilisateur</span>
            <span className="hd-input"><span className="hd-typed" /><span className="hd-caret" /></span></div>
          <div className="hd-field f2"><span className="hd-label">Mot de passe</span>
            <span className="hd-input"><span className="hd-dots">••••••••</span></span></div>
          <div className="hd-btn">Se connecter</div>
          <div className="hd-ok">✓ Connecté · 23 interventions trouvées</div>
        </div>
        <span className="hd-ripple" />
        <svg className="hd-cursor" width="22" height="22" viewBox="0 0 24 24">
          <path d="M4 2l15 9-6.5 1.6L9.6 19z" fill="#111827" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="hd-steps">
        {["Saisir « demo » dans Utilisateur", "Saisir {{motDePasse}}", "Cliquer « Se connecter »"].map((t, i) => (
          <div className="hd-step" key={t}>
            <span className={`hd-thumb t${i}`}><span className="hd-mark" /></span>
            <span className="hd-step-text"><span className="hd-n">{i + 1}</span>{t}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
