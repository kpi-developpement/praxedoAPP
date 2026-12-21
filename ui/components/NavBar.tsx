"use client";

import { CircleDot, History, Search, Workflow, Wrench } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import CommandPalette from "./CommandPalette";
import NotificationBell from "./NotificationBell";

const LINKS = [
  { href: "/", label: "Flows", icon: Workflow },
  { href: "/recorder", label: "Enregistreur", icon: CircleDot },
  { href: "/runs", label: "Exécutions", icon: History },
  { href: "/tools", label: "Outils", icon: Wrench },
];

/** Barre de navigation flottante : l'onglet actif est suivi par une pastille qui glisse. */
export default function NavBar() {
  const path = usePathname();
  const [hover, setHover] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/flows") : path.startsWith(href));
  const highlighted = hover ?? LINKS.find((l) => active(l.href))?.href ?? null;

  return (
    <div className="nav-wrap">
      <header className="nav-shell">
        <Link href="/" className="nav-brand" aria-label="Accueil">
          <span className="nav-logo">P</span>
          <span>Praxedo <span className="muted-on-dark">Automation</span></span>
        </Link>
        <nav className="nav-links" onMouseLeave={() => setHover(null)}>
          {LINKS.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={`nav-link ${active(href) ? "active" : ""}`}
                  onMouseEnter={() => setHover(href)}>
              {highlighted === href && (
                <motion.span layoutId="nav-pill" className="nav-pill" />
              )}
              <Icon size={16} strokeWidth={2} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <button className="nav-search" onClick={() => setPaletteOpen(true)} aria-label="Rechercher (Ctrl+K)">
          <Search size={15} />
          <span>Rechercher…</span>
          <kbd>Ctrl K</kbd>
        </button>
        <NotificationBell />
      </header>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
