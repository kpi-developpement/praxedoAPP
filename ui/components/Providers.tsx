"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/** Animations Motion : coupées automatiquement si le système demande moins d'animations. */
export default function Providers({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={{ type: "spring", stiffness: 420, damping: 34 }}>{children}</MotionConfig>;
}
