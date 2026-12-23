import assert from "node:assert/strict";
import { test } from "node:test";

import { groupByFolder, keepFile, lastSegment, normalizeName } from "./files.ts";

const f = (path: string) => ({ name: path.split("/").pop()!, path, file: {} as File });

test("noms de dossiers comparés sans accents, majuscules ni ponctuation", () => {
  assert.equal(normalizeName("Délai REE & audit"), normalizeName("delai ree et audit"));
  assert.equal(normalizeName("P1-P2"), normalizeName("p1 p2"));
  assert.notEqual(normalizeName("Délai"), normalizeName("Délai REE & audit"));
});

test("fichiers Excel rangés par sous-dossier dans l'ordre du flow, dossier manquant visible", () => {
  const files = [
    f("base donnée BI partagé/SAV/b.xlsx"),
    f("base donnée BI partagé/SAV/a.xlsx"),
    f("base donnée BI partagé/SAV/~$a.xlsx"),
    f("base donnée BI partagé/Delai REE & Audit/x.xlsx"),
    f("base donnée BI partagé/Délai/y10.xlsx"),
    f("base donnée BI partagé/Délai/y9.xlsx"),
    f("base donnée BI partagé/Délai/notes.txt"),
    f("base donnée BI partagé/Archives/z.xlsx"),
    f("base donnée BI partagé/racine.xlsx"),
  ];
  const { root, groups } = groupByFolder(files, ["SAV", "Délai REE & audit", "Délai", "CQ GP"], [".xlsx"]);
  assert.equal(root, "base donnée BI partagé");
  assert.deepEqual(groups.map((g) => [g.name, g.missing, g.files.map((x) => x.name)]), [
    ["SAV", false, ["a.xlsx", "b.xlsx"]],
    ["Delai REE & Audit", false, ["x.xlsx"]],
    ["Délai", false, ["y9.xlsx", "y10.xlsx"]],
    ["CQ GP", true, []],
    ["Archives", false, ["z.xlsx"]],
  ]);
});

test("fichiers temporaires exclus, dernier dossier d'un chemin Windows", () => {
  assert.ok(!keepFile("~$rapport.xlsx", [".xlsx"]));
  assert.ok(keepFile("Rapport.XLSX", [".xlsx"]));
  assert.equal(lastSegment("C:\\Users\\Zouheir.BELHOUJI\\OneDrive - KYNTUS\\base donnée BI partagé"), "base donnée BI partagé");
});

test("par défaut, chaque sous-dossier ne donne que son dernier fichier modifié", async () => {
  const { defaultPicks, fileKey, latestFile } = await import("./files.ts");
  const mk = (name: string, t: number) => ({ name, path: `base/SAV/${name}`, file: { name, size: 10, lastModified: t } as unknown as File });
  const res = groupByFolder([mk("janvier.xlsx", 100), mk("mars.xlsx", 300), mk("fevrier.xlsx", 200), mk("avril.xlsx", 250)], ["SAV"], [".xlsx"]);
  const sav = res.groups[0];
  assert.equal(latestFile(sav.files)?.name, "mars.xlsx");
  assert.deepEqual(Object.keys(defaultPicks(res.groups)), ["SAV/mars.xlsx"]);
  assert.equal(fileKey(sav.files[0]), "SAV/avril.xlsx");
});
