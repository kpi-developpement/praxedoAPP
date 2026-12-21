package com.kpi.praxedo.notify;

import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import com.kpi.praxedo.config.AppProperties;

/**
 * Notifications : gardées en base (cloche dans l'UI) et envoyées à un webhook si configuré.
 * Le corps envoyé contient "text" (Slack, Teams, Google Chat) et "content" (Discord).
 */
@Service
public class NotificationService {

    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);

    private final NotificationRepository repository;
    private final AppProperties props;
    private final RestClient http = RestClient.create();

    public NotificationService(NotificationRepository repository, AppProperties props) {
        this.repository = repository;
        this.props = props;
    }

    public Notification notify(Long flowId, Long runId, String level, String title, String message, String flowWebhook) {
        Notification n = new Notification();
        n.setFlowId(flowId);
        n.setRunId(runId);
        n.setLevel(level == null ? "info" : level);
        n.setTitle(title);
        n.setMessage(message);
        Notification saved = repository.save(n);

        String webhook = flowWebhook != null && !flowWebhook.isBlank() ? flowWebhook : props.webhookUrl();
        if (webhook != null && !webhook.isBlank()) {
            String text = "[" + n.getLevel().toUpperCase() + "] " + title + (message == null ? "" : "\n" + message);
            try {
                http.post().uri(webhook)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(Map.of("text", text, "content", text))
                        .retrieve()
                        .toBodilessEntity();
            } catch (Exception e) {
                log.warn("Webhook de notification en échec: {}", e.getMessage());
            }
        }
        return saved;
    }
}
