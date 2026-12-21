package com.kpi.praxedo.run;

import java.io.IOException;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Set;

import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.fasterxml.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api")
public class RunController {

    private final RunService service;
    private final RunEventBus bus;
    private final ScreenshotStore screenshots;

    public RunController(RunService service, RunEventBus bus, ScreenshotStore screenshots) {
        this.service = service;
        this.bus = bus;
        this.screenshots = screenshots;
    }

    /** Lance un flow. Corps optionnel : { "variables": { ... } } */
    @PostMapping("/flows/{flowId}/runs")
    public Run start(@PathVariable Long flowId, @RequestBody(required = false) JsonNode body) {
        return service.start(flowId, body == null ? null : body.get("variables"));
    }

    @GetMapping("/runs")
    public List<Run> list(@RequestParam(required = false) Long flowId) {
        return service.list(flowId);
    }

    @GetMapping("/runs/{id}")
    public Run get(@PathVariable Long id) {
        return service.get(id);
    }

    @GetMapping("/runs/{id}/logs")
    public List<RunLog> logs(@PathVariable Long id) {
        return service.logs(id);
    }

    @PostMapping("/runs/{id}/stop")
    public Run stop(@PathVariable Long id) {
        return service.stop(id);
    }

    @PostMapping("/runs/{id}/pause")
    public Run pause(@PathVariable Long id) {
        return service.pause(id, true);
    }

    @PostMapping("/runs/{id}/resume")
    public Run resume(@PathVariable Long id) {
        return service.pause(id, false);
    }

    /** Flux en direct : rejoue les logs existants puis envoie les nouveaux (events: log, status, data, notify). */
    @GetMapping(path = "/runs/{id}/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream(@PathVariable Long id) {
        Run run = service.get(id);
        SseEmitter emitter = bus.subscribe(id);
        for (RunLog entry : service.logs(id)) {
            bus.send(emitter, "log", entry);
        }
        bus.send(emitter, "status", run);
        if (run.getOutput() != null) {
            bus.send(emitter, "data", run.getOutput());
        }
        if (run.getStatus().isFinished()) {
            emitter.complete();
        }
        return emitter;
    }

    @GetMapping("/runs/{id}/screenshots/{name}")
    public ResponseEntity<FileSystemResource> screenshot(@PathVariable Long id, @PathVariable String name) {
        Path file = screenshots.resolve(id, name);
        if (!Files.exists(file)) {
            throw new NoSuchElementException("Capture introuvable");
        }
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).body(new FileSystemResource(file));
    }

    /** Export CSV d'un dataset extrait (séparateur ';' pour Excel FR). */
    @GetMapping("/runs/{id}/datasets/{name}.csv")
    public ResponseEntity<String> csv(@PathVariable Long id, @PathVariable String name) throws IOException {
        Run run = service.get(id);
        JsonNode rows = run.getOutput() == null ? null : run.getOutput().path("datasets").get(name);
        if (rows == null || !rows.isArray()) {
            throw new NoSuchElementException("Dataset '" + name + "' introuvable");
        }
        Set<String> headers = new LinkedHashSet<>();
        for (JsonNode row : rows) {
            Iterator<String> it = row.fieldNames();
            while (it.hasNext()) {
                headers.add(it.next());
            }
        }
        StringWriter out = new StringWriter();
        out.write('\uFEFF');
        out.write(String.join(";", headers.stream().map(RunController::cell).toList()));
        out.write("\r\n");
        for (JsonNode row : rows) {
            List<String> cells = new ArrayList<>();
            for (String h : headers) {
                JsonNode v = row.get(h);
                cells.add(cell(v == null || v.isNull() ? "" : v.isTextual() ? v.asText() : v.toString()));
            }
            out.write(String.join(";", cells));
            out.write("\r\n");
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"run-" + id + "-" + name + ".csv\"")
                .contentType(new MediaType("text", "csv", java.nio.charset.StandardCharsets.UTF_8))
                .body(out.toString());
    }

    private static String cell(String v) {
        if (v.contains(";") || v.contains("\"") || v.contains("\n")) {
            return "\"" + v.replace("\"", "\"\"") + "\"";
        }
        return v;
    }
}
