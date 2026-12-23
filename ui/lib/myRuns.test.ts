import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const store = new Map<string, string>();
// localStorage minimal pour node
(globalThis as unknown as { window: object }).window = {};
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  length: 0,
};

const { isMine, myRun, rememberRun, rememberFolders, rememberedFolders } = await import("./myRuns.ts");

beforeEach(() => store.clear());

test("un run n'est suivi que dans le navigateur qui l'a lancé", () => {
  assert.equal(isMine(12), false);
  rememberRun(12, 3, 7);
  assert.equal(isMine(12), true);
  assert.equal(isMine(13), false);
  assert.equal(myRun(12)?.total, 7);
});

test("les sous-dossiers choisis sont gardés par flow sur ce PC", () => {
  rememberFolders(4, { SAV: true, "perf rang": false });
  assert.deepEqual(rememberedFolders(4), { SAV: true, "perf rang": false });
  assert.equal(rememberedFolders(5), null);
});
