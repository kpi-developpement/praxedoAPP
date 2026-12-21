import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

test("le bookmarklet utilise le même générateur de sélecteur que le worker", (t) => {
  const workerFile = new URL("../../worker/app/js/selector.js", import.meta.url);
  if (!existsSync(workerFile)) return t.skip("worker absent");
  const body = readFileSync(workerFile, "utf8").split("\n").slice(2).join("\n").trim();
  const picker = readFileSync(new URL("../public/picker.js", import.meta.url), "utf8");
  assert.ok(picker.includes(body));
});
