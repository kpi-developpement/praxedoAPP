import type { Metadata } from "next";
import type { ReactNode } from "react";

import Effects from "@/components/Effects";
import NavBar from "@/components/NavBar";
import RunDock from "@/components/RunDock";

import "./globals.css";

export const metadata: Metadata = {
  title: "Praxedo Automation",
  description: "Automatiser les tâches répétitives dans le navigateur",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <Effects />
        <NavBar />
        <main className="page">{children}</main>
        <RunDock />
      </body>
    </html>
  );
}
