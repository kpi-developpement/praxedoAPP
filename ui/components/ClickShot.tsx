"use client";

import type { ElementRef } from "@/lib/types";

/** Image de l'endroit où l'utilisateur a cliqué pendant l'enregistrement, avec un repère sur le point exact. */
export default function ClickShot({ refInfo, size = "md" }: { refInfo?: ElementRef; size?: "sm" | "md" | "lg" }) {
  if (!refInfo) return null;
  if (refInfo.clickShot && refInfo.clickPoint) {
    const p = refInfo.clickPoint;
    return (
      <span className={`click-shot ${size}`} title="L'endroit exact où vous avez cliqué">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/jpeg;base64,${refInfo.clickShot}`} alt="Endroit cliqué" draggable={false} />
        <span className="click-dot" style={{ left: `${(p.x / p.w) * 100}%`, top: `${(p.y / p.h) * 100}%` }} />
      </span>
    );
  }
  if (refInfo.shot) {
    return (
      <span className={`click-shot ${size} element`} title="L'élément utilisé pendant l'enregistrement">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/jpeg;base64,${refInfo.shot}`} alt="Élément enregistré" draggable={false} />
      </span>
    );
  }
  return null;
}
