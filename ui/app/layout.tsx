import type { Metadata } from "next";
import type { ReactNode } from "react";

import NavBar from "@/components/NavBar";

import "./globals.css";

export const metadata: Metadata = {
  title: "Praxedo Automation",
  description: "Automatiser les tâches répétitives dans le navigateur",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>
        <NavBar />
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
