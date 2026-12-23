"use client";

import { createContext, useContext } from "react";

import type { FlowDefinition } from "@/lib/types";

export interface EditorApi {
  /** Teste un sélecteur (ou un HTML collé) sur la page du scanner ; apply remet le sélecteur trouvé dans le step. */
  testSelector: (selector: string, apply?: (selector: string) => void) => void;
  /** Le flow en cours d'édition (variables, mots de passe) et de quoi changer la valeur d'une variable. */
  def?: FlowDefinition;
  setVariable?: (name: string, value: string) => void;
}

export const EditorContext = createContext<EditorApi>({ testSelector: () => undefined });
export const useEditor = () => useContext(EditorContext);
