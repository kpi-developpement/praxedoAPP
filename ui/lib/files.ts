/** Choix des fichiers au lancement : le dossier principal choisi dans le navigateur, rangé par sous-dossier. */

export interface PickedFile {
  file: File;
  /** Chemin sous le dossier principal, sans le nom du fichier (ex : « Délai REE & audit » ou « SAV/2024 »). */
  folder: string;
  name: string;
}

/** Clé d'un fichier dans le dossier choisi (sous-dossier + nom). */
export const fileKey = (f: PickedFile) => `${f.folder}/${f.name}`;

/** Le fichier modifié le plus récemment d'un sous-dossier (celui pris par défaut). */
export function latestFile(files: PickedFile[]): PickedFile | undefined {
  return files.reduce<PickedFile | undefined>((best, f) => (!best || f.file.lastModified > best.file.lastModified ? f : best), undefined);
}

/** Choix par défaut : pour chaque sous-dossier, seulement son dernier fichier modifié. */
export function defaultPicks(groups: FolderGroup[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const g of groups) {
    const last = latestFile(g.files);
    if (last) out[fileKey(last)] = true;
  }
  return out;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1048576).toFixed(bytes < 10 * 1048576 ? 1 : 0)} Mo`;
  return `${(bytes / 1073741824).toFixed(1)} Go`;
}

export interface FolderGroup {
  /** Nom réel du sous-dossier trouvé (ou nom attendu s'il manque). */
  name: string;
  /** Nom attendu par le flow qui correspond, s'il y en a un. */
  wanted?: string;
  missing: boolean;
  files: PickedFile[];
}

/** Compare des noms de dossiers sans tenir compte des majuscules, accents, espaces et ponctuation. */
export function normalizeName(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " et ").replace(/[^a-z0-9]+/g, "");
}

const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

/** Fichiers gardés : bonne extension, pas les fichiers temporaires d'Excel (« ~$... ») ni les fichiers cachés. */
export function keepFile(name: string, extensions: string[]): boolean {
  if (name.startsWith("~$") || name.startsWith(".")) return false;
  const lower = name.toLowerCase();
  return extensions.length === 0 || extensions.some((e) => lower.endsWith(e.toLowerCase()));
}

/**
 * Range les fichiers du dossier choisi par sous-dossier (premier niveau), dans l'ordre voulu par le flow :
 * d'abord les dossiers attendus (même écrits un peu différemment), puis les autres. Un dossier attendu
 * introuvable est gardé dans la liste, marqué « missing », pour que l'utilisateur le voie.
 */
export function groupByFolder(files: { name: string; path: string; file: File }[], wanted: string[], extensions: string[]):
  { root: string; groups: FolderGroup[] } {
  const root = files[0]?.path.split("/")[0] ?? "";
  const byTop = new Map<string, PickedFile[]>();
  for (const f of files) {
    const parts = f.path.split("/");
    if (parts.length < 3 || !keepFile(f.name, extensions)) continue; // fichier à la racine : ignoré
    const top = parts[1];
    const list = byTop.get(top) ?? [];
    list.push({ file: f.file, folder: parts.slice(1, -1).join("/"), name: f.name });
    byTop.set(top, list);
  }
  for (const list of byTop.values()) list.sort((a, b) => collator.compare(a.folder + "/" + a.name, b.folder + "/" + b.name));

  const used = new Set<string>();
  const groups: FolderGroup[] = [];
  for (const w of wanted) {
    const key = normalizeName(w);
    const real = [...byTop.keys()].find((k) => !used.has(k) && normalizeName(k) === key);
    if (real) {
      used.add(real);
      groups.push({ name: real, wanted: w, missing: false, files: byTop.get(real)! });
    } else {
      groups.push({ name: w, wanted: w, missing: true, files: [] });
    }
  }
  for (const [name, list] of [...byTop.entries()].sort((a, b) => collator.compare(a[0], b[0]))) {
    if (!used.has(name)) groups.push({ name, missing: false, files: list });
  }
  return { root, groups };
}

/** Dernier dossier d'un chemin Windows ou Unix (ex : « base donnée BI partagé »). */
export function lastSegment(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
}
