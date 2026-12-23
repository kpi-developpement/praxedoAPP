import assert from "node:assert/strict";
import { test } from "node:test";

import { applyHeals, cloneStep, countSteps, moveItem, newStep, previewTemplate, sentence, summary } from "./steps.ts";
import type { Step } from "./types.ts";

test("newStep gives sensible defaults", () => {
  const loop = newStep("loop");
  assert.equal(loop.mode, "count");
  assert.deepEqual(loop.steps, []);
  assert.ok(newStep("click").id.length >= 6);
});

test("cloneStep renews ids recursively", () => {
  const loop = newStep("loop", { steps: [newStep("click", { selector: "#a" })] });
  const copy = cloneStep(loop);
  assert.notEqual(copy.id, loop.id);
  assert.notEqual(copy.steps![0].id, loop.steps![0].id);
  assert.equal(copy.steps![0].selector, "#a");
});

test("moveItem and countSteps", () => {
  assert.deepEqual(moveItem([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(moveItem([1, 2, 3], 0, -1), [1, 2, 3]);
  const ifStep = newStep("if", { then: [newStep("click")], else: [newStep("click"), newStep("wait")] });
  assert.equal(countSteps([ifStep, newStep("wait")]), 5);
});

test("summary and template preview", () => {
  assert.equal(summary(newStep("type", { selector: "#u", value: "{{user}}" })), "#u ← {{user}}");
  assert.equal(previewTemplate("{{baseUrl}}/login?x={{nope}}", { baseUrl: "http://a" }), "http://a/login?x={{nope}}");
});

test("applyHeals remplace le sélecteur réparé, même dans une boucle, et garde l'ancien en secours", () => {
  const steps: Step[] = [
    { id: "a", type: "click", selector: "#old", ref: { candidates: ["#old"], shot: "x" } },
    { id: "l", type: "loop", mode: "count", times: 2, steps: [{ id: "b", type: "type", selector: "#f", value: "v" }] },
  ];
  const out = applyHeals(steps, [
    { stepId: "a", old: "#old", new: "button:has-text(\"OK\")" },
    { stepId: "b", old: "#f", new: "input[name=\"q\"]" },
  ]);
  assert.equal(out[0].selector, "button:has-text(\"OK\")");
  assert.deepEqual(out[0].ref?.candidates, ["button:has-text(\"OK\")", "#old"]);
  assert.equal(out[0].ref?.shot, "x");
  assert.equal(out[1].steps?.[0].selector, "input[name=\"q\"]");
  assert.equal(steps[0].selector, "#old"); // l'original n'est pas modifié
});

test("sentence ne répète pas « Attendre » quand le nom du step commence déjà par ce verbe", () => {
  assert.equal(sentence({ id: "w", type: "waitFor", selector: "#t", label: "Attendre le tableau" }), "Attendre le tableau");
  assert.equal(sentence({ id: "w", type: "waitFor", selector: "#t" }), "Attendre #t");
});
