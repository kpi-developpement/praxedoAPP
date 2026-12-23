"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

gsap.registerPlugin(ScrollTrigger, SplitText);

const REVEAL = ".card, .start-card, .empty-box, .browser, .summary, .run-grid > *";
const SKIP = ".rec-screen, .live-screen, .dock, .rec-menu, .rec-dialog";

/**
 * Mise en scène à chaque changement de page (GSAP) :
 * - le contenu arrive en fondu avec un léger flou ;
 * - le titre se révèle mot par mot ;
 * - les cartes apparaissent l'une après l'autre quand elles entrent à l'écran.
 * Rien ne bouge si l'utilisateur a demandé moins d'animations.
 */
export default function MotionDirector() {
  const pathname = usePathname();

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const main = document.querySelector<HTMLElement>("main.page");
    if (!main) return;
    const splits: SplitText[] = [];
    const ctx = gsap.context(() => {
      gsap.fromTo(main, { autoAlpha: 0, y: 10, filter: "blur(6px)" },
        { autoAlpha: 1, y: 0, filter: "blur(0px)", duration: 0.5, ease: "power3.out", clearProps: "filter,transform,opacity,visibility" });

      const title = main.querySelector<HTMLElement>(".page-head h1, .hero h1");
      if (title) {
        const split = SplitText.create(title, { type: "words", mask: "words" });
        splits.push(split);
        // Le découpage est retiré dès la fin : React retrouve son titre tel quel.
        gsap.from(split.words, { yPercent: 110, duration: 0.8, ease: "expo.out", stagger: 0.06, delay: 0.05,
                                 onComplete: () => split.revert() });
      }
      const sub = main.querySelectorAll<HTMLElement>(".page-head > span, .page-head > div > .muted, .hero-sub");
      if (sub.length) gsap.from(sub, { autoAlpha: 0, y: 12, duration: 0.6, ease: "power2.out", delay: 0.25, stagger: 0.08 });

      const items = Array.from(main.querySelectorAll<HTMLElement>(REVEAL)).filter((el) => !el.closest(SKIP));
      if (items.length) {
        gsap.set(items, { autoAlpha: 0, y: 26 });
        ScrollTrigger.batch(items, {
          start: "top 95%",
          once: true,
          onEnter: (batch) => gsap.to(batch, { autoAlpha: 1, y: 0, duration: 0.7, ease: "power3.out", stagger: 0.07,
                                                clearProps: "transform,opacity,visibility" }),
        });
        // Filet de sécurité : rien ne doit rester caché si une carte n'a jamais « déclenché ».
        gsap.delayedCall(2.5, () => gsap.to(items.filter((el) => getComputedStyle(el).visibility === "hidden"),
          { autoAlpha: 1, y: 0, duration: 0.3, clearProps: "transform,opacity,visibility" }));
      }
      ScrollTrigger.refresh();
    }, main);
    return () => {
      splits.forEach((s) => s.revert());
      ctx.revert();
    };
  }, [pathname]);

  return null;
}
