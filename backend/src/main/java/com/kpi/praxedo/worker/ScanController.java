package com.kpi.praxedo.worker;

import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import com.fasterxml.jackson.databind.JsonNode;

/** Passe les demandes de scan de page et de test de sélecteur au worker. */
@RestController
@RequestMapping("/api")
public class ScanController {

    private final WorkerClient worker;

    public ScanController(WorkerClient worker) {
        this.worker = worker;
    }

    @PostMapping("/scan")
    public ResponseEntity<?> scan(@RequestBody JsonNode request) {
        return call(() -> worker.scan(request));
    }

    @PostMapping("/scan/selector")
    public ResponseEntity<?> testSelector(@RequestBody JsonNode request) {
        return call(() -> worker.testSelector(request));
    }

    /** Convertit un élément HTML collé (depuis l'inspecteur) en sélecteur. */
    @PostMapping("/selector/from-html")
    public ResponseEntity<?> selectorFromHtml(@RequestBody JsonNode request) {
        return call(() -> worker.selectorFromHtml(request));
    }

    @PostMapping("/validate")
    public ResponseEntity<?> validate(@RequestBody JsonNode definition) {
        return call(() -> worker.validate(definition));
    }

    @GetMapping("/worker/health")
    public ResponseEntity<?> health() {
        return call(worker::health);
    }

    private ResponseEntity<?> call(java.util.function.Supplier<JsonNode> fn) {
        try {
            return ResponseEntity.ok(fn.get());
        } catch (RestClientResponseException e) {
            return ResponseEntity.status(e.getStatusCode()).body(e.getResponseBodyAsString());
        } catch (RestClientException e) {
            return ResponseEntity.status(502).body(Map.of("error", "Worker injoignable: " + e.getMessage()));
        }
    }
}
