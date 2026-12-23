import type { Metadata } from "next";
import type { ReactNode } from "react";

import Effects from "@/components/Effects";
import MotionDirector from "@/components/MotionDirector";
import NavBar from "@/components/NavBar";
import Providers from "@/components/Providers";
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
        <Providers>
          <Effects />
          <NavBar />
          <main className="page">{children}</main>
          <RunDock />
          <MotionDirector />
        </Providers>
      </body>
    </html>
  );
}
