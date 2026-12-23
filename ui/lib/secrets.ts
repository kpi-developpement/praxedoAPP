/** Mots de passe des flows : le backend les garde chiffrés et ne les renvoie jamais en clair. */
export const SECRET_MASK = "••••••••";
const SECRET_NAME = /(pass|pwd|mdp|motdepasse|secret|token|apikey|api_key)/i;

export function isSecretName(name: string, secrets?: string[]): boolean {
  return (secrets ?? []).includes(name) || SECRET_NAME.test(name);
}

/** Valeur déjà enregistrée côté serveur (chiffrée) : l'app ne la connaît pas. */
export function isStoredSecret(value: unknown): boolean {
  return typeof value === "string" && (value.startsWith("enc:v1:") || value === SECRET_MASK);
}

/** « https://site/page Titre de la page » -> « https://site/page ». */
export function cleanUrl(url: string): string {
  const u = url.trim();
  return /^https?:\/\//i.test(u) ? u.split(/\s+/)[0] : u;
}

/** Steps qui, rejoués, feraient une vraie action sur le site (valider, supprimer, envoyer...). */
const RISKY = /(valid|enregistr|sauvegard|supprim|effac|envoy|confirm|soumet|submit|save|delete|remove|send|clôtur|clotur|termin|annul|pay|transf|publi|archiv)/i;
export function isRiskyStep(s: { type: string; label?: string; selector?: string; value?: string }): boolean {
  if (s.type !== "click" && s.type !== "press") return false;
  return RISKY.test(`${s.label ?? ""} ${s.selector ?? ""}`);
}
