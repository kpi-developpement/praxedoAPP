"use client";

import { createContext, useContext } from "react";

export interface EditorApi {
  /** Teste un sélecteur sur la page du scanner. */
  testSelector: (selector: string) => void;
}

export const EditorContext = createContext<EditorApi>({ testSelector: () => undefined });
export const useEditor = () => useContext(EditorContext);
