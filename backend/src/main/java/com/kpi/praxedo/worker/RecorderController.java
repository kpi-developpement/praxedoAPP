package com.kpi.praxedo.worker;

import java.util.HashMap;
import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Démarre une session de l'enregistreur en direct sur le worker. L'UI se connecte ensuite directement
 * au WebSocket du worker avec l'id et la clé à usage unique renvoyés ici (le secret du worker reste côté serveur).
 */
@RestController
@RequestMapping("/api/recorder/sessions")
public class RecorderController {

    private final WorkerClient worker;
    private final com.kpi.praxedo.config.AppProperties props;

    private final com.kpi.praxedo.flow.FlowService flows;
    private final com.kpi.praxedo.secret.FlowSecrets secrets;

    public RecorderController(WorkerClient worker, com.kpi.praxedo.config.AppProperties props,
                              com.kpi.praxedo.flow.FlowService flows, com.kpi.praxedo.secret.FlowSecrets secrets) {
        this.worker = worker;
        this.props = props;
        this.flows = flows;
        this.secrets = secrets;
    }

    /**
     * Corps : { "url": "...", "flowId": 3 } (flowId optionnel : réutilise la session/cookies du flow).
     * Avec "replayUntil": N, le navigateur rejoue d'abord les N premiers steps du flow (pour ajouter ou refaire
     * un step au milieu) : comme un vrai run, avec les mots de passe déchiffrés ici et jamais renvoyés à l'app.
     */
    @PostMapping
    public ResponseEntity<?> start(@RequestBody JsonNode body) {
        String url = com.kpi.praxedo.flow.FlowValidator.cleanUrl(body.path("url").asText(""));
        Map<String, Object> request = new HashMap<>();
        if (body.hasNonNull("flowId")) {
            // le certificat invalide accepté par le flow l'est aussi dans l'enregistreur de ce flow
            try {
                JsonNode hosts = flows.get(body.get("flowId").asLong()).getDefinition().path("settings").path("allowInvalidCertHosts");
                if (hosts.isArray()) {
                    request.put("insecureHosts", hosts);
                }
            } catch (java.util.NoSuchElementException e) {
                // flow inconnu : enregistreur sans exception de certificat
            }
        }
        if (body.hasNonNull("flowId") && body.hasNonNull("replayUntil")) {
            com.kpi.praxedo.flow.Flow flow = flows.get(body.get("flowId").asLong());
            com.fasterxml.jackson.databind.node.ObjectNode def =
                    ((com.fasterxml.jackson.databind.node.ObjectNode) flow.getDefinition()).deepCopy();
            int n = Math.max(0, body.get("replayUntil").asInt());
            com.fasterxml.jackson.databind.node.ArrayNode all = (com.fasterxml.jackson.databind.node.ArrayNode) def.withArray("steps");
            com.fasterxml.jackson.databind.node.ArrayNode before = def.arrayNode();
            for (int i = 0; i < Math.min(n, all.size()); i++) {
                before.add(all.get(i));
            }
            def.set("steps", before);
            secrets.reveal((com.fasterxml.jackson.databind.node.ObjectNode) def.withObject("variables"));
            request.put("replay", def);
            boolean reuse = def.path("settings").path("reuseSession").asBoolean(false);
            request.put("sessionKey", reuse ? "flow-" + flow.getId() : null);
            request.put("url", url.isBlank() ? def.path("startUrl").asText("about:blank") : url);
        } else {
            if (url.isBlank()) {
                return ResponseEntity.badRequest().body(Map.of("error", "url obligatoire"));
            }
            request.put("url", url);
            request.put("sessionKey", body.hasNonNull("flowId") ? "flow-" + body.get("flowId").asLong() : "recorder");
        }
        // Pour que le worker puisse renvoyer la vidéo de l'enregistrement au flow créé ensuite.
        String base = props.callbackBase() == null || props.callbackBase().isBlank()
                ? "http://localhost:8080" : props.callbackBase();
        request.put("backendUrl", base);
        try {
            return ResponseEntity.ok(worker.startRecorder(request));
        } catch (RestClientResponseException e) {
            return ResponseEntity.status(e.getStatusCode()).body(e.getResponseBodyAsString());
        } catch (RestClientException e) {
            return ResponseEntity.status(502).body(Map.of("error", "Worker injoignable: " + e.getMessage()));
        }
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> stop(@PathVariable String id) {
        try {
            worker.stopRecorder(id);
        } catch (RestClientException e) {
            // déjà fermée
        }
        return ResponseEntity.noContent().build();
    }
}
