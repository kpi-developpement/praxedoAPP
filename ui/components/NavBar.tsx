"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import NotificationBell from "./NotificationBell";

const LINKS = [
  { href: "/", label: "Flows" },
  { href: "/recorder", label: "Enregistreur" },
  { href: "/runs", label: "Exécutions" },
  { href: "/tools", label: "Outils" },
];

export default function NavBar() {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" || path.startsWith("/flows") : path.startsWith(href));
  return (
    <header className="topbar">
      <span className="brand">Praxedo Automation</span>
      <nav>
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className={active(l.href) ? "active" : ""}>
            {l.label}
          </Link>
        ))}
      </nav>
      <NotificationBell />
    </header>
  );
}
