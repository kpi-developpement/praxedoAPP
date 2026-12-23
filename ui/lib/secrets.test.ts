import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanUrl, isRiskyStep, isSecretName, isStoredSecret } from "./secrets.ts";

test("cleanUrl enlève le titre collé derrière l'adresse", () => {
  assert.equal(cleanUrl("https://eu5.praxedo.com/eTech/AdvancedSearchWorkOrder.do Praxedo Web - Sign In"),
    "https://eu5.praxedo.com/eTech/AdvancedSearchWorkOrder.do");
  assert.equal(cleanUrl("  {{baseUrl}}/login.html "), "{{baseUrl}}/login.html");
});

test("mots de passe reconnus et valeurs enregistrées", () => {
  assert.ok(isSecretName("motDePasse"));
  assert.ok(isSecretName("password"));
  assert.ok(isSecretName("code", ["code"]));
  assert.ok(!isSecretName("user"));
  assert.ok(isStoredSecret("enc:v1:abc"));
  assert.ok(!isStoredSecret("s3cret"));
});

test("steps qui feraient une vraie action si on les rejoue", () => {
  assert.ok(isRiskyStep({ type: "click", label: "Valider l'intervention" }));
  assert.ok(isRiskyStep({ type: "click", selector: "#btn-delete" }));
  assert.ok(!isRiskyStep({ type: "click", label: "Suivant" }));
  assert.ok(!isRiskyStep({ type: "type", label: "Enregistrer" }));
});
