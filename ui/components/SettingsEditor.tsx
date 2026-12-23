"use client";

import type { FlowSettings } from "@/lib/types";

export default function SettingsEditor({ value, onChange }: { value: FlowSettings; onChange: (s: FlowSettings) => void }) {
  const set = (patch: Partial<FlowSettings>) => onChange({ ...value, ...patch });
  const n = (v: string) => (v === "" ? undefined : Number(v));
  return (
    <div className="fields">
      <label className="field"><span>Attente par défaut entre deux actions (ms)</span>
        <input type="number" min={0} value={value.defaultDelayMs ?? 500} onChange={(e) => set({ defaultDelayMs: n(e.target.value) })} />
      </label>
      <label className="field"><span>Timeout par défaut d'un step (ms)</span>
        <input type="number" min={500} value={value.stepTimeoutMs ?? 10000} onChange={(e) => set({ stepTimeoutMs: n(e.target.value) })} />
      </label>
      <label className="field"><span>Attente max après l&apos;envoi d&apos;un fichier (secondes)</span>
        <input type="number" min={5} value={Math.round((value.uploadWaitMs ?? 180000) / 1000)}
               onChange={(e) => set({ uploadWaitMs: (n(e.target.value) ?? 180) * 1000 })} />
        <span className="help">Le robot attend la réponse du site avant d&apos;actualiser. Augmentez pour les gros fichiers.</span>
      </label>
      <label className="field"><span>Largeur de la fenêtre</span>
        <input type="number" value={value.viewportWidth ?? 1366} onChange={(e) => set({ viewportWidth: n(e.target.value) })} />
      </label>
      <label className="field"><span>Hauteur de la fenêtre</span>
        <input type="number" value={value.viewportHeight ?? 768} onChange={(e) => set({ viewportHeight: n(e.target.value) })} />
      </label>
      <label className="check"><input type="checkbox" checked={value.screenshotOnError !== false}
                                      onChange={(e) => set({ screenshotOnError: e.target.checked })} /> Capture d'écran à chaque erreur</label>
      <label className="check"><input type="checkbox" checked={!!value.reuseSession}
                                      onChange={(e) => set({ reuseSession: e.target.checked })} /> Garder la session (cookies) entre les runs</label>
      <label className="field wide"><span>Sites au certificat expiré ou invalide acceptés pour ce flow seulement (séparés par des virgules)</span>
        <input className="mono" placeholder="mig-dashboard.kyntus.fr" defaultValue={(value.allowInvalidCertHosts ?? []).join(", ")}
               onBlur={(e) => set({ allowInvalidCertHosts: e.target.value.split(/[,\s]+/).map((h) => h.trim()).filter(Boolean) })} />
      </label>
      <label className="check"><input type="checkbox" checked={value.recordVideo !== false}
                                      onChange={(e) => set({ recordVideo: e.target.checked })} /> Filmer chaque run (mots de passe masqués)</label>
      <label className="check"><input type="checkbox" checked={value.selfHeal !== false}
                                      onChange={(e) => set({ selfHeal: e.target.checked })} /> Retrouver tout seul un élément qui a changé sur le site</label>
      <label className="check"><input type="checkbox" checked={value.notifyOnFailure !== false}
                                      onChange={(e) => set({ notifyOnFailure: e.target.checked })} /> Notifier si le run échoue</label>
      <label className="check"><input type="checkbox" checked={!!value.notifyOnFinish}
                                      onChange={(e) => set({ notifyOnFinish: e.target.checked })} /> Notifier à la fin du run</label>
      <label className="field wide"><span>Webhook de notification (Slack, Teams, Discord, Google Chat…) — optionnel</span>
        <input className="mono" placeholder="https://hooks.slack.com/services/..." value={value.webhookUrl ?? ""}
               onChange={(e) => set({ webhookUrl: e.target.value || undefined })} />
      </label>
    </div>
  );
}
