package com.kpi.praxedo.worker;

import java.util.Map;

import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import com.fasterxml.jackson.databind.JsonNode;
import com.kpi.praxedo.config.AppProperties;

/** Client HTTP vers le worker FastAPI (exécution Playwright). */
@Component
public class WorkerClient {

    private final RestClient client;

    public WorkerClient(AppProperties props) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5_000);
        factory.setReadTimeout(120_000);
        String token = props.workerToken() == null ? "" : props.workerToken();
        this.client = RestClient.builder()
                .baseUrl(props.workerUrl() == null ? "http://localhost:8000" : props.workerUrl())
                .requestFactory(factory)
                .defaultHeader("X-Worker-Token", token)
                .build();
    }

    public void startRun(Map<String, Object> payload) {
        client.post().uri("/runs").contentType(MediaType.APPLICATION_JSON).body(payload)
                .retrieve().toBodilessEntity();
    }

    public void stopRun(Long runId) {
        client.post().uri("/runs/{id}/stop", runId).retrieve().toBodilessEntity();
    }

    public void pauseRun(Long runId) {
        client.post().uri("/runs/{id}/pause", runId).retrieve().toBodilessEntity();
    }

    public void resumeRun(Long runId) {
        client.post().uri("/runs/{id}/resume", runId).retrieve().toBodilessEntity();
    }

    public JsonNode scan(JsonNode request) {
        return client.post().uri("/scan").contentType(MediaType.APPLICATION_JSON).body(request)
                .retrieve().body(JsonNode.class);
    }

    public JsonNode testSelector(JsonNode request) {
        return client.post().uri("/scan/selector").contentType(MediaType.APPLICATION_JSON).body(request)
                .retrieve().body(JsonNode.class);
    }

    public JsonNode selectorFromHtml(JsonNode request) {
        return client.post().uri("/selector/from-html").contentType(MediaType.APPLICATION_JSON).body(request)
                .retrieve().body(JsonNode.class);
    }

    public JsonNode startRecorder(Map<String, Object> request) {
        return client.post().uri("/recorder/sessions").contentType(MediaType.APPLICATION_JSON).body(request)
                .retrieve().body(JsonNode.class);
    }

    public void stopRecorder(String id) {
        client.delete().uri("/recorder/sessions/{id}", id).retrieve().toBodilessEntity();
    }

    public JsonNode validate(JsonNode definition) {
        return client.post().uri("/validate").contentType(MediaType.APPLICATION_JSON)
                .body(Map.of("flow", definition))
                .retrieve().body(JsonNode.class);
    }

    public JsonNode health() {
        return client.get().uri("/health").retrieve().body(JsonNode.class);
    }
}
