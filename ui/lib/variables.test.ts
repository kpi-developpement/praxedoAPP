import assert from "node:assert/strict";
import { test } from "node:test";

import type { FlowDefinition } from "./types.ts";
import { missingVariables, successMessageFrom, usedVariables, variableLabel, variablesIn } from "./variables.ts";

const def: FlowDefinition = {
  startUrl: "https://site/",
  variables: { identifiant: "", motDePasse: "", messageSucces: "", fichiers: "" },
  optionalVariables: ["messageSucces"],
  fileInput: { variable: "fichiers" },
  steps: [
    { id: "a", type: "type", selector: "#u", value: "{{identifiant}}" },
    { id: "b", type: "type", selector: "#p", value: "{{motDePasse}}" },
    { id: "l", type: "loop", mode: "data", source: "fichiers", steps: [
      { id: "c", type: "upload", selector: "#f", value: "{{item.chemin}}" },
      { id: "d", type: "waitFor", selector: "{{messageSucces}}" },
    ] },
  ],
} as unknown as FlowDefinition;

test("les variables à demander au lancement, en mots simples", () => {
  assert.deepEqual(usedVariables(def).sort(), ["identifiant", "messageSucces", "motDePasse"]);
  assert.deepEqual(missingVariables(def).sort(), ["identifiant", "motDePasse"]);
  assert.equal(variableLabel("motDePasse"), "Mot de passe");
  assert.equal(variableLabel("numeroClient"), "Numero client");
  // un mot de passe déjà enregistré (masqué par le serveur) ne manque pas
  const saved = { ...def, variables: { ...def.variables, identifiant: "z", motDePasse: "••••••••" } };
  assert.deepEqual(missingVariables(saved), []);
  assert.deepEqual(variablesIn("Saisir {{identifiant}} puis {{item.nom}}"), ["identifiant"]);
});

test("le message du site devient un message de réussite valable pour tous les fichiers", () => {
  assert.equal(successMessageFrom("Fichier « a.xlsx » importé avec succès", "a.xlsx"), "importé avec succès");
  assert.equal(successMessageFrom("Import terminé"), "Import terminé");
});
