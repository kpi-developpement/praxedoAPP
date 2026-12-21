import assert from "node:assert/strict";
import { test } from "node:test";

import { cloneStep, countSteps, moveItem, newStep, previewTemplate, summary } from "./steps.ts";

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
