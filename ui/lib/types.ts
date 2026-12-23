export type StepType =
  | "navigate" | "click" | "type" | "select" | "press" | "hover" | "scroll"
  | "wait" | "waitFor" | "extract" | "extractTable" | "extractList"
  | "setVariable" | "screenshot" | "refresh" | "script" | "notify"
  | "loop" | "if" | "break" | "assert" | "upload";

export type ConditionKind =
  | "selectorExists" | "selectorVisible" | "textOnPage" | "urlContains"
  | "variableEquals" | "variableContains" | "variableNotEmpty" | "always";

export interface Condition {
  kind: ConditionKind;
  selector?: string;
  text?: string;
  variable?: string;
  value?: string;
  negate?: boolean;
}

export interface Step {
  id: string;
  type: StepType;
  label?: string;
  enabled?: boolean;
  selector?: string;
  value?: string;
  url?: string;
  key?: string;
  script?: string;
  message?: string;
  level?: "info" | "success" | "warn" | "error";
  attribute?: string;
  saveAs?: string;
  dataset?: string;
  columns?: string[];
  fields?: Record<string, string>;
  append?: boolean;
  ms?: number;
  state?: "visible" | "attached" | "hidden" | "detached";
  mode?: "count" | "while" | "elements" | "data";
  times?: number;
  maxIterations?: number;
  source?: string;
  condition?: Condition;
  steps?: Step[];
  then?: Step[];
  else?: Step[];
  delayBeforeMs?: number;
  delayAfterMs?: number;
  timeoutMs?: number;
  retries?: number;
  /** Boucle : un tour en échec n'arrête pas les suivants ; résultat de chaque tour gardé. */
  continueOnError?: boolean;
  resultDataset?: string;
  itemLabel?: string;
  /** Ce step prouve que l'élément du tour a réussi (ex : message de réussite du site). */
  itemCheck?: boolean;
  onError?: "inherit" | "retry" | "refresh" | "skip" | "stop";
  /** Pris pendant l'enregistrement : autres sélecteurs, empreinte et petite image de l'élément. */
  ref?: ElementRef;
}

export interface ElementRef {
  candidates?: string[];
  fingerprint?: Record<string, unknown>;
  shot?: string | null;
  /** Image de la page autour de l'endroit cliqué (JPEG base64) et position du clic dans cette image. */
  clickShot?: string;
  clickPoint?: { x: number; y: number; w: number; h: number };
}

export interface Heal {
  stepId: string;
  old: string;
  new: string;
  how: string;
}

export type ErrorKind = "any" | "timeout" | "not_found" | "navigation" | "script" | "assertion";

export interface ErrorRule {
  name: string;
  watch?: boolean;
  kinds?: ErrorKind[];
  textOnPage?: string;
  selectorVisible?: string;
  urlContains?: string;
  notify?: boolean;
  message?: string;
  refresh?: boolean;
  waitMs?: number;
  then?: "retry" | "skip" | "stop";
  maxAttempts?: number;
}

export interface FlowSettings {
  defaultDelayMs?: number;
  stepTimeoutMs?: number;
  screenshotOnError?: boolean;
  reuseSession?: boolean;
  /** Sites au certificat invalide (ex : expiré) acceptés pour ce flow seulement. */
  allowInvalidCertHosts?: string[];
  recordVideo?: boolean;
  selfHeal?: boolean;
  notifyOnFinish?: boolean;
  notifyOnFailure?: boolean;
  webhookUrl?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  /** Après l'envoi d'un fichier : temps max pour que le site l'ait vraiment reçu (ms). */
  uploadWaitMs?: number;
}

export interface FlowDefinition {
  startUrl?: string;
  /** Noms des variables secrètes (mots de passe) en plus de celles reconnues à leur nom. */
  secrets?: string[];
  /** Flow qui prend des fichiers choisis au lancement (un dossier du PC, ses sous-dossiers). */
  fileInput?: FileInput;
  templateId?: string;
  /** Noms lisibles et explications des variables (ex : motDePasse -> « Mot de passe »). */
  variableLabels?: Record<string, string>;
  variableHelp?: Record<string, string>;
  /** Variables qui peuvent rester vides (ex : message de réussite au premier essai). */
  optionalVariables?: string[];
  steps: Step[];
  errorRules?: ErrorRule[];
  variables?: Record<string, string>;
  settings?: FlowSettings;
}

export interface FileInput {
  variable: string;
  rootHint?: string;
  folders?: string[];
  extensions?: string[];
}

export interface RunItem {
  element: string;
  status: "ok" | "unconfirmed" | "failed";
  detail: string;
  nom?: string;
  dossier?: string;
  siteMessage?: string;
  http?: number;
  sha256?: string;
  ms?: number;
}

export interface Flow {
  id: number;
  name: string;
  description?: string;
  definition: FlowDefinition;
  createdAt?: string;
  updatedAt?: string;
}

export type RunStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "STOPPED";

export interface Run {
  id: number;
  flowId: number;
  flowName: string;
  status: RunStatus;
  error?: string;
  stepsDone: number;
  liveKey?: string;
  currentStepId?: string;
  paused?: boolean;
  variables?: Record<string, unknown>;
  output?: { datasets?: Record<string, Record<string, string>[]>; variables?: Record<string, unknown>; heals?: Heal[]; items?: RunItem[] };
  createdAt?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface RunLog {
  id: number;
  runId: number;
  ts: string;
  level: "info" | "warn" | "error" | "debug";
  stepId?: string;
  stepType?: string;
  message: string;
  screenshot?: string;
}

export interface Notification {
  id: number;
  runId?: number;
  flowId?: number;
  level: string;
  title: string;
  message?: string;
  read: boolean;
  createdAt: string;
}

export interface ScanResult {
  title: string;
  url: string;
  tables: { selector: string; caption: string; headers: string[]; rowCount: number; sample: string[][] }[];
  inputs: { selector: string; tag: string; type: string; name: string; label: string; placeholder: string; options?: string[] }[];
  clickables: { selector: string; textSelector: string | null; tag: string; text: string; href: string }[];
  frames: number;
  screenshot?: string | null;
}

export interface SelectorCandidate {
  selector: string;
  reason: string;
  count?: number;
  samples?: string[];
}

export interface HtmlConversion {
  ok: boolean;
  selector: string | null;
  reason: string | null;
  action: StepType | null;
  description: string | null;
  candidates: SelectorCandidate[];
  options: { description: string; selector: string; reason: string; action: StepType | null; candidates: SelectorCandidate[] }[];
  message: string;
}

export interface SelectorTest {
  selector: string | null;
  converted: boolean;
  count: number;
  samples: string[];
  explanation: string;
  candidates: SelectorCandidate[];
}
