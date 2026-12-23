import type { Condition, ConditionKind, Step, StepType } from "./types";

export type FieldKind =
  | "selector" | "text" | "url" | "number" | "textarea" | "checkbox" | "select" | "columns" | "fields" | "condition";

export interface FieldSpec {
  key: keyof Step;
  label: string;
  kind: FieldKind;
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  /** Afficher le champ seulement si cette fonction renvoie true. */
  when?: (step: Step) => boolean;
  /** Case à cocher décochée par défaut. */
  off?: boolean;
}

export interface StepSpec {
  type: StepType;
  label: string;
  group: "Navigation" | "Actions" | "Attente" | "Données" | "Logique" | "Autres";
  help: string;
  fields: FieldSpec[];
  container?: boolean;
}

const sel = (help?: string): FieldSpec => ({
  key: "selector",
  label: "Sélecteur",
  kind: "selector",
  placeholder: "#id, .classe, ou collez l'élément HTML copié depuis l'inspecteur",
  help,
});

export const STEP_SPECS: StepSpec[] = [
  { type: "navigate", label: "Ouvrir une URL", group: "Navigation", help: "Va sur une page.",
    fields: [{ key: "url", label: "URL", kind: "url", placeholder: "https://..." }] },
  { type: "refresh", label: "Rafraîchir la page", group: "Navigation", help: "Recharge la page actuelle.", fields: [] },
  { type: "click", label: "Cliquer", group: "Actions", help: "Clique sur un élément.", fields: [sel()] },
  { type: "type", label: "Saisir du texte", group: "Actions", help: "Remplit un champ (vide le champ avant).",
    fields: [sel(), { key: "value", label: "Texte", kind: "text", placeholder: "texte ou {{variable}}" }] },
  { type: "select", label: "Choisir dans une liste", group: "Actions", help: "Choisit une option d'un <select> (valeur ou texte).",
    fields: [sel(), { key: "value", label: "Option", kind: "text" }] },
  { type: "press", label: "Appuyer sur une touche", group: "Actions", help: "Enter, Tab, Escape, Control+A...",
    fields: [{ key: "key", label: "Touche", kind: "text", placeholder: "Enter" }, { ...sel("Optionnel : élément ciblé") }] },
  { type: "hover", label: "Survoler", group: "Actions", help: "Passe la souris sur un élément (menus).", fields: [sel()] },
  { type: "scroll", label: "Défiler", group: "Actions", help: "Fait défiler jusqu'à l'élément, ou d'un écran si vide.",
    fields: [{ ...sel("Optionnel") }] },
  { type: "wait", label: "Attendre (durée)", group: "Attente", help: "Pause fixe.",
    fields: [{ key: "ms", label: "Durée (ms)", kind: "number" }] },
  { type: "waitFor", label: "Attendre un élément", group: "Attente", help: "Attend qu'un élément apparaisse (ou disparaisse).",
    fields: [sel(), { key: "state", label: "État attendu", kind: "select", options: [
      { value: "visible", label: "visible" }, { value: "attached", label: "présent dans la page" },
      { value: "hidden", label: "caché" }, { value: "detached", label: "disparu" }] },
      { key: "itemCheck", label: "Prouve que l'élément du tour a réussi (ex : message de réussite)", kind: "checkbox", off: true,
        help: "Dans une boucle « un élément par tour » : sans ce signe, l'élément est noté « à vérifier », jamais « réussi »." }] },
  { type: "upload", label: "Envoyer un fichier", group: "Actions",
    help: "Donne un fichier au site : au champ fichier, ou au bouton qui ouvre la fenêtre « choisir un fichier ».",
    fields: [sel("Le bouton (ex : « Choisir un fichier ») ou le champ <input type=file>."),
      { key: "value", label: "Fichier", kind: "text", placeholder: "{{item.chemin}}",
        help: "Dans une boucle sur les fichiers choisis au lancement : {{item.chemin}}" }] },
  { type: "extract", label: "Lire une valeur", group: "Données", help: "Lit le texte ou un attribut et le garde dans une variable.",
    fields: [sel(), { key: "attribute", label: "Quoi lire", kind: "text", placeholder: "text (défaut), value, html, href..." },
      { key: "saveAs", label: "Variable", kind: "text", placeholder: "numero" },
      { key: "dataset", label: "Ajouter au dataset (optionnel)", kind: "text" }] },
  { type: "extractTable", label: "Extraire un tableau", group: "Données", help: "Lit un <table> ligne par ligne.",
    fields: [sel(), { key: "dataset", label: "Dataset", kind: "text", placeholder: "interventions" },
      { key: "columns", label: "Colonnes à garder (vide = toutes)", kind: "columns" },
      { key: "append", label: "Ajouter aux lignes déjà extraites", kind: "checkbox" }] },
  { type: "extractList", label: "Extraire une liste", group: "Données", help: "Lit des éléments répétés (cartes, lignes en div).",
    fields: [sel("Sélecteur de chaque élément répété"), { key: "dataset", label: "Dataset", kind: "text" },
      { key: "fields", label: "Champs", kind: "fields", help: "nom → sous-sélecteur ; vide = texte ; @href = attribut" },
      { key: "append", label: "Ajouter aux lignes déjà extraites", kind: "checkbox" }] },
  { type: "setVariable", label: "Définir une variable", group: "Données", help: "Donne une valeur à une variable.",
    fields: [{ key: "saveAs", label: "Variable", kind: "text" }, { key: "value", label: "Valeur", kind: "text" }] },
  { type: "loop", label: "Boucle", group: "Logique", container: true, help: "Répète un groupe de steps.",
    fields: [
      { key: "mode", label: "Type de boucle", kind: "select", options: [
        { value: "count", label: "N fois" },
        { value: "while", label: "Tant que (condition)" },
        { value: "elements", label: "Pour chaque élément trouvé" },
        { value: "data", label: "Pour chaque ligne d'un dataset" }] },
      { key: "times", label: "Nombre de tours", kind: "number", when: (s) => s.mode === "count" },
      { key: "condition", label: "Condition", kind: "condition", when: (s) => s.mode === "while" },
      { key: "selector", label: "Sélecteur des éléments", kind: "selector", when: (s) => s.mode === "elements",
        help: "Dans la boucle, utilisez {{loop.selector}} pour viser l'élément courant." },
      { key: "source", label: "Dataset ou variable liste", kind: "text", when: (s) => s.mode === "data",
        help: "Dans la boucle : {{item.NomDeColonne}}" },
      { key: "maxIterations", label: "Maximum de tours (sécurité)", kind: "number" },
      { key: "continueOnError", label: "Un tour en échec n'arrête pas les suivants (résultat de chacun gardé)", kind: "checkbox", off: true },
      { key: "itemLabel", label: "Nom de l'élément dans le résumé", kind: "text", placeholder: "{{item.dossier}} / {{item.nom}}",
        when: (s) => !!s.continueOnError },
      { key: "resultDataset", label: "Dataset des résultats (pour le CSV)", kind: "text", placeholder: "résultats",
        when: (s) => !!s.continueOnError },
    ] },
  { type: "if", label: "Si / Sinon", group: "Logique", container: true, help: "Exécute un groupe ou l'autre.",
    fields: [{ key: "condition", label: "Condition", kind: "condition" }] },
  { type: "break", label: "Sortir de la boucle", group: "Logique", help: "Arrête la boucle en cours.", fields: [] },
  { type: "assert", label: "Vérifier", group: "Logique", help: "Déclenche une erreur si la condition est fausse.",
    fields: [{ key: "condition", label: "Condition", kind: "condition" }] },
  { type: "notify", label: "Notifier", group: "Autres", help: "Envoie une notification (app + webhook).",
    fields: [{ key: "level", label: "Niveau", kind: "select", options: [
      { value: "info", label: "info" }, { value: "success", label: "succès" },
      { value: "warn", label: "alerte" }, { value: "error", label: "erreur" }] },
      { key: "message", label: "Message", kind: "text", placeholder: "{{datasets.interventions|count}} lignes" }] },
  { type: "screenshot", label: "Capture d'écran", group: "Autres", help: "Ajoute une capture dans les logs.", fields: [] },
  { type: "script", label: "Script JS", group: "Autres", help: "Exécute une fonction JS dans la page. Reçoit les variables.",
    fields: [{ key: "script", label: "Fonction", kind: "textarea", placeholder: "(vars) => document.title" },
      { key: "saveAs", label: "Garder le résultat dans", kind: "text" }] },
];

export const SPEC_BY_TYPE: Record<StepType, StepSpec> = Object.fromEntries(
  STEP_SPECS.map((s) => [s.type, s]),
) as Record<StepType, StepSpec>;

export const CONDITION_KINDS: { value: ConditionKind; label: string; needs: ("selector" | "text" | "variable" | "value")[] }[] = [
  { value: "selectorExists", label: "L'élément existe", needs: ["selector"] },
  { value: "selectorVisible", label: "L'élément est visible", needs: ["selector"] },
  { value: "textOnPage", label: "La page contient le texte", needs: ["text"] },
  { value: "urlContains", label: "L'URL contient", needs: ["text"] },
  { value: "variableEquals", label: "La variable est égale à", needs: ["variable", "value"] },
  { value: "variableContains", label: "La variable contient", needs: ["variable", "value"] },
  { value: "variableNotEmpty", label: "La variable n'est pas vide", needs: ["variable"] },
  { value: "always", label: "Toujours", needs: [] },
];

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function newStep(type: StepType, extra: Partial<Step> = {}): Step {
  const base: Step = { id: newId(), type };
  if (type === "loop") Object.assign(base, { mode: "count", times: 2, maxIterations: 100, steps: [] });
  if (type === "if") Object.assign(base, { condition: { kind: "selectorExists" } as Condition, then: [], else: [] });
  if (type === "assert") base.condition = { kind: "selectorExists" };
  if (type === "wait") base.ms = 1000;
  if (type === "waitFor") base.state = "visible";
  if (type === "press") base.key = "Enter";
  if (type === "extractTable" || type === "extractList") Object.assign(base, { dataset: "donnees", append: true });
  if (type === "notify") base.level = "info";
  return { ...base, ...extra };
}

/** Résumé lisible d'un step pour la liste. */
export function summary(step: Step): string {
  const spec = SPEC_BY_TYPE[step.type];
  const target = step.url || step.selector || step.key || step.saveAs || step.message || "";
  if (step.type === "loop") {
    if (step.mode === "count") return `${step.times ?? 0} fois`;
    if (step.mode === "while") return `tant que ${conditionText(step.condition)}`;
    if (step.mode === "elements") return `pour chaque ${step.selector ?? ""}`;
    return `pour chaque ligne de ${step.source ?? ""}`;
  }
  if (step.type === "if" || step.type === "assert") return conditionText(step.condition);
  if (step.type === "type" || step.type === "select") return `${step.selector ?? ""} ← ${step.value ?? ""}`;
  if (step.type === "wait") return `${step.ms ?? 0} ms`;
  return target || spec?.help || "";
}

export function conditionText(c?: Condition): string {
  if (!c) return "(aucune condition)";
  const kind = CONDITION_KINDS.find((k) => k.value === c.kind)?.label ?? c.kind;
  const target = c.selector || c.text || [c.variable, c.value].filter(Boolean).join(" = ");
  return `${c.negate ? "NON " : ""}${kind.toLowerCase()} ${target ?? ""}`.trim();
}

/** Copie profonde d'un step avec de nouveaux ids (pour dupliquer). */
export function cloneStep(step: Step): Step {
  const copy: Step = { ...step, id: newId() };
  for (const key of ["steps", "then", "else"] as const) {
    if (step[key]) copy[key] = step[key]!.map(cloneStep);
  }
  return copy;
}

export function moveItem<T>(list: T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const copy = [...list];
  const [item] = copy.splice(index, 1);
  copy.splice(target, 0, item);
  return copy;
}

/** Nombre total de steps (sous-steps compris). */
export function countSteps(steps: Step[]): number {
  return steps.reduce(
    (n, s) => n + 1 + countSteps(s.steps ?? []) + countSteps(s.then ?? []) + countSteps(s.else ?? []),
    0,
  );
}

/** Remplace {{var}} par les valeurs connues (aperçu de l'URL pour le scanner). */
export function previewTemplate(text: string, vars: Record<string, string> = {}): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, name: string) => (name in vars ? vars[name] : m));
}

/** Couleur par famille de step (pastille sur les cartes). */
export const GROUP_COLORS: Record<StepSpec["group"], string> = {
  Navigation: "#2457d6",
  Actions: "#0f8a74",
  Attente: "#b7791f",
  Données: "#7c3aed",
  Logique: "#475467",
  Autres: "#98a2b3",
};

const quote = (t?: string) => (t ? `« ${t.length > 50 ? t.slice(0, 50) + "…" : t} »` : "");

/** Phrase lisible qui décrit le step (« Saisir « demo » dans Nom d'utilisateur »). */
export function sentence(step: Step): string {
  const target = step.label && !["click", "type", "select"].includes(step.type) ? step.label : step.selector ?? "";
  const named = step.label || step.selector || "";
  switch (step.type) {
    case "navigate": return `Ouvrir ${step.url ?? ""}`;
    case "refresh": return "Rafraîchir la page";
    case "upload": return `Envoyer le fichier ${step.value || "?"} avec ${step.label ? quote(step.label) : step.selector ?? ""}`;
    case "click": return `Cliquer sur ${step.label ? quote(step.label) : step.selector ?? ""}`;
    case "type": return `Saisir ${quote(step.value) || "(vide)"} dans ${named}`;
    case "select": return `Choisir ${quote(step.value)} dans ${named}`;
    case "press": return `Appuyer sur ${step.key ?? "Entrée"}${step.selector ? ` dans ${step.selector}` : ""}`;
    case "hover": return `Survoler ${named}`;
    case "scroll": return step.selector ? `Défiler jusqu'à ${named}` : "Défiler la page";
    case "wait": return `Attendre ${((step.ms ?? 0) / 1000).toLocaleString("fr-FR")} s`;
    case "waitFor": return /^attendre\b/i.test(target) ? target : `Attendre ${target}`;
    case "extract": return `Lire ${target} → {{${step.saveAs ?? "valeur"}}}`;
    case "extractTable": return `Extraire le tableau ${step.selector ?? ""} → ${step.dataset ?? ""}`;
    case "extractList": return `Extraire la liste ${step.selector ?? ""} → ${step.dataset ?? ""}`;
    case "setVariable": return `{{${step.saveAs ?? ""}}} = ${quote(step.value)}`;
    case "notify": return `Notifier ${quote(step.message)}`;
    case "screenshot": return "Capture d'écran";
    case "script": return "Script JS";
    case "break": return "Sortir de la boucle";
    case "assert": return `Vérifier : ${conditionText(step.condition)}`;
    case "if": return `Si ${conditionText(step.condition)}`;
    case "loop": return `Boucle : ${summary(step)}`;
    default: return summary(step);
  }
}

/** Remplace, dans les steps (et les sous-steps), les sélecteurs que le run a dû réparer.
 *  L'ancien sélecteur est gardé en secours dans la référence de l'élément. */
export function applyHeals(steps: Step[], heals: { stepId: string; new: string; old: string }[]): Step[] {
  const byId = new Map(heals.map((h) => [h.stepId, h]));
  const walk = (list: Step[] | undefined): Step[] | undefined =>
    list?.map((s) => {
      const h = byId.get(s.id);
      const next: Step = { ...s, steps: walk(s.steps), then: walk(s.then), else: walk(s.else) };
      if (!next.steps) delete next.steps;
      if (!next.then) delete next.then;
      if (!next.else) delete next.else;
      if (h) {
        const candidates = [h.new, ...(s.ref?.candidates ?? []).filter((c) => c !== h.new)];
        if (h.old && !candidates.includes(h.old)) candidates.push(h.old);
        next.selector = h.new;
        next.ref = { ...(s.ref ?? {}), candidates: candidates.slice(0, 8) };
      }
      return next;
    });
  return walk(steps) ?? [];
}
