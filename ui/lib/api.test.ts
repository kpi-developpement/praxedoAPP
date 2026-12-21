import assert from "node:assert/strict";
import { test } from "node:test";

import { recorderSocketUrl, resolveApiUrl } from "./api.ts";

test("une URL complète est gardée telle quelle", () => {
  assert.equal(resolveApiUrl("http://10.10.10.25:7322", { protocol: "http:", hostname: "x" }), "http://10.10.10.25:7322");
});

test("':port' suit l'hôte de la page", () => {
  assert.equal(resolveApiUrl(":7322", { protocol: "http:", hostname: "10.10.10.25" }), "http://10.10.10.25:7322");
  assert.equal(resolveApiUrl(":7322", { protocol: "https:", hostname: "praxedo.local" }), "https://praxedo.local:7322");
  assert.equal(resolveApiUrl(":7322"), "http://localhost:7322");
});

test("adresse WebSocket de l'enregistreur", () => {
  assert.equal(recorderSocketUrl("abc", "k/1"), "ws://localhost:8000/recorder/ws/abc?key=k%2F1");
});
