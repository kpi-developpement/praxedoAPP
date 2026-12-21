package com.kpi.praxedo.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Configuration de l'application (préfixe "app" dans application.yml).
 *
 * @param workerUrl     URL du worker FastAPI qui exécute les flows
 * @param workerToken   secret partagé entre backend et worker (header X-Worker-Token)
 * @param callbackBase  URL du backend telle que le worker la voit (pour envoyer les événements)
 * @param dataDir       dossier où sont stockées les captures d'écran
 * @param webhookUrl    webhook global de notification (Slack, Discord, Teams...), optionnel
 * @param corsOrigins   origines autorisées pour l'UI
 * @param seedDemo      créer le flow de démo au démarrage si aucun flow n'existe
 */
@ConfigurationProperties(prefix = "app")
public record AppProperties(
        String workerUrl,
        String workerToken,
        String callbackBase,
        String dataDir,
        String webhookUrl,
        String corsOrigins,
        boolean seedDemo
) {
}
