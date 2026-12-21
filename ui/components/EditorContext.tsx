"use client";

import { createContext, useContext } from "react";

export interface EditorApi {
  /** Teste un sélecteur (ou un HTML collé) sur la page du scanner ; apply remet le sélecteur trouvé dans le step. */
  testSelector: (selector: string, apply?: (selector: string) => void) => void;
}

export const EditorContext = createContext<EditorApi>({ testSelector: () => undefined });
export const useEditor = () => useContext(EditorContext);
