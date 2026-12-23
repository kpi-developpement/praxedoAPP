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

    public RecorderController(WorkerClient worker, com.kpi.praxedo.config.AppProperties props) {
        this.worker = worker;
        this.props = props;
    }

    /** Corps : { "url": "...", "flowId": 3 } (flowId optionnel : réutilise la session/cookies du flow). */
    @PostMapping
    public ResponseEntity<?> start(@RequestBody JsonNode body) {
        String url = body.path("url").asText("");
        if (url.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "url obligatoire"));
        }
        Map<String, Object> request = new HashMap<>();
        request.put("url", url);
        request.put("sessionKey", body.hasNonNull("flowId") ? "flow-" + body.get("flowId").asLong() : "recorder");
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
