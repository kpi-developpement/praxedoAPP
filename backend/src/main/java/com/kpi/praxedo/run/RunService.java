package com.kpi.praxedo.run;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kpi.praxedo.config.AppProperties;
import com.kpi.praxedo.flow.Flow;
import com.kpi.praxedo.flow.FlowService;
import com.kpi.praxedo.notify.NotificationService;
import com.kpi.praxedo.worker.WorkerClient;

@Service
public class RunService {

    private static final Logger log = LoggerFactory.getLogger(RunService.class);

    private final RunRepository runs;
    private final RunLogRepository logs;
    private final FlowService flows;
    private final WorkerClient worker;
    private final RunEventBus bus;
    private final ScreenshotStore screenshots;
    private final NotificationService notifications;
    private final AppProperties props;
    private final ObjectMapper mapper;

    public RunService(RunRepository runs, RunLogRepository logs, FlowService flows, WorkerClient worker,
                      RunEventBus bus, ScreenshotStore screenshots, NotificationService notifications,
                      AppProperties props, ObjectMapper mapper) {
        this.runs = runs;
        this.logs = logs;
        this.flows = flows;
        this.worker = worker;
        this.bus = bus;
        this.screenshots = screenshots;
        this.notifications = notifications;
        this.props = props;
        this.mapper = mapper;
    }

    public List<Run> list(Long flowId) {
        return flowId == null ? runs.findTop100ByOrderByIdDesc() : runs.findTop100ByFlowIdOrderByIdDesc(flowId);
    }

    public Run get(Long id) {
        return runs.findById(id).orElseThrow(() -> new NoSuchElementException("Run " + id + " introuvable"));
    }

    public List<RunLog> logs(Long runId) {
        return logs.findByRunIdOrderByIdAsc(runId);
    }

    /** Crée le run puis demande au worker de l'exécuter. Les variables passées écrasent celles du flow. */
    @org.springframework.beans.factory.annotation.Autowired
    private com.kpi.praxedo.secret.FlowSecrets secrets;

    @org.springframework.beans.factory.annotation.Autowired
    private com.kpi.praxedo.upload.UploadStore uploads;

    public Run start(Long flowId, JsonNode overrideVariables) {
        return startWithFiles(flowId, overrideVariables, null, java.util.List.of());
    }

    /** Lancement avec les fichiers choisis par l'utilisateur : le worker les télécharge depuis le backend. */
    public Run startWithFiles(Long flowId, JsonNode overrideVariables, String batch,
                              java.util.List<com.kpi.praxedo.upload.UploadStore.Saved> files) {
        Flow flow = flows.get(flowId);
        ObjectNode definition = flow.getDefinition().deepCopy();
        ObjectNode vars = definition.has("variables") && definition.get("variables").isObject()
                ? (ObjectNode) definition.get("variables") : definition.putObject("variables");
        if (overrideVariables != null && overrideVariables.isObject()) {
            overrideVariables.fields().forEachRemaining(e -> {
                // « •••••••• » = mot de passe masqué d'un run précédent : on garde celui du flow
                if (!(e.getValue().isTextual() && com.kpi.praxedo.secret.FlowSecrets.MASK.equals(e.getValue().asText()))) {
                    vars.set(e.getKey(), e.getValue());
                }
            });
        }

        Run run = new Run();
        run.setFlowId(flow.getId());
        run.setFlowName(flow.getName());
        run.setVariables(secrets.masked(vars, definition));
        secrets.reveal(vars); // en clair seulement dans la demande envoyée au worker
        run.setLiveKey(java.util.UUID.randomUUID().toString().replace("-", ""));
        run = runs.save(run);

        Map<String, Object> payload = new HashMap<>();
        payload.put("runId", run.getId());
        payload.put("flowId", flow.getId());
        payload.put("flow", definition);
        payload.put("sessionKey", "flow-" + flow.getId());
        payload.put("liveKey", run.getLiveKey());
        payload.put("callbackUrl", callbackBase() + "/api/internal/runs/" + run.getId() + "/events");
        if (batch != null && !files.isEmpty()) {
            java.util.List<Map<String, Object>> list = new java.util.ArrayList<>();
            for (var f : files) {
                list.add(Map.of("id", f.id(), "name", f.name(), "folder", f.folder(), "sha256", f.sha256(),
                        "url", callbackBase() + "/api/internal/uploads/" + batch + "/" + f.id()));
            }
            payload.put("files", list);
            payload.put("filesVariable", definition.path("fileInput").path("variable").asText("fichiers"));
            uploads.attach(run.getId(), batch);
        }
        try {
            worker.startRun(payload);
        } catch (Exception e) {
            log.warn("Impossible de lancer le run {} sur le worker: {}", run.getId(), e.getMessage());
            uploads.runFinished(run.getId());
            run.setStatus(RunStatus.FAILED);
            run.setError("Worker injoignable: " + e.getMessage());
            run.setFinishedAt(Instant.now());
            run = runs.save(run);
            notifications.notify(flow.getId(), run.getId(), "error", "Run #" + run.getId() + " non lancé",
                    run.getError(), webhookOf(flow.getDefinition()));
        }
        return run;
    }

    public Run stop(Long runId) {
        Run run = get(runId);
        if (run.getStatus().isFinished()) {
            return run;
        }
        try {
            worker.stopRun(runId);
        } catch (Exception e) {
            // Le worker ne connaît plus ce run (redémarré ?) : on le marque arrêté directement.
            run.setStatus(RunStatus.STOPPED);
            run.setFinishedAt(Instant.now());
            run.setError("Arrêté (worker injoignable)");
            run = runs.save(run);
            bus.publish(runId, "status", run);
            bus.complete(runId);
        }
        return run;
    }

    public Run pause(Long runId, boolean pause) {
        Run run = get(runId);
        if (run.getStatus().isFinished()) {
            return run;
        }
        if (pause) {
            worker.pauseRun(runId);
        } else {
            worker.resumeRun(runId);
        }
        return run;
    }

    /** Traite un événement envoyé par le worker. */
    public void handleEvent(Long runId, WorkerEvent event) {
        Run run = get(runId);
        switch (event.type() == null ? "" : event.type()) {
            case "log" -> {
                RunLog entry = new RunLog();
                entry.setRunId(runId);
                entry.setTs(Instant.now());
                entry.setLevel(event.level() == null ? "info" : event.level());
                entry.setStepId(event.stepId());
                entry.setStepType(event.stepType());
                entry.setMessage(event.message());
                entry.setScreenshot(screenshots.save(runId, event.screenshot()));
                bus.publish(runId, "log", logs.save(entry));
                if (event.stepsDone() != null) {
                    run.setStepsDone(event.stepsDone());
                    runs.save(run);
                }
            }
            case "status" -> updateStatus(run, event);
            case "data" -> {
                ObjectNode out = mapper.createObjectNode();
                out.set("datasets", event.datasets() == null ? mapper.createObjectNode() : event.datasets());
                out.set("variables", event.variables() == null ? mapper.createObjectNode() : event.variables());
                if (event.heals() != null && event.heals().isArray() && !event.heals().isEmpty()) {
                    out.set("heals", event.heals());
                }
                if (event.items() != null && event.items().isArray() && !event.items().isEmpty()) {
                    out.set("items", event.items());
                }
                run.setOutput(out);
                bus.publish(runId, "data", runs.save(run).getOutput());
            }
            case "progress" -> {
                String state = event.state() == null ? "" : event.state();
                if (state.equals("running") && event.stepId() != null) {
                    run.setCurrentStepId(event.stepId());
                }
                if (state.equals("paused") || state.equals("resumed")) {
                    run.setPaused(state.equals("paused"));
                }
                if (event.stepsDone() != null) {
                    run.setStepsDone(event.stepsDone());
                }
                runs.save(run);
                java.util.Map<String, Object> progress = new java.util.HashMap<>();
                progress.put("stepId", event.stepId());
                progress.put("state", state);
                progress.put("ms", event.ms());
                progress.put("stepsDone", run.getStepsDone());
                bus.publish(runId, "progress", progress);
            }
            case "notify" -> {
                Flow flow = flows.get(run.getFlowId());
                bus.publish(runId, "notify", notifications.notify(run.getFlowId(), runId, event.level(),
                        event.title() == null ? "Run #" + runId : event.title(), event.message(),
                        webhookOf(flow.getDefinition())));
            }
            default -> throw new IllegalArgumentException("Type d'événement inconnu: " + event.type());
        }
    }

    private void updateStatus(Run run, WorkerEvent event) {
        RunStatus status;
        try {
            status = RunStatus.valueOf(event.status().toUpperCase());
        } catch (Exception e) {
            throw new IllegalArgumentException("Statut inconnu: " + event.status());
        }
        run.setStatus(status);
        if (status == RunStatus.RUNNING && run.getStartedAt() == null) {
            run.setStartedAt(Instant.now());
        }
        if (event.stepsDone() != null) {
            run.setStepsDone(event.stepsDone());
        }
        if (status.isFinished()) {
            uploads.runFinished(run.getId()); // les copies des fichiers choisis ne servent plus
            run.setFinishedAt(Instant.now());
            run.setError(event.error());
            run.setPaused(false);
        }
        run = runs.save(run);
        bus.publish(run.getId(), "status", run);

        if (status.isFinished()) {
            Flow flow = flows.get(run.getFlowId());
            JsonNode settings = flow.getDefinition().path("settings");
            String webhook = webhookOf(flow.getDefinition());
            if (status == RunStatus.FAILED && settings.path("notifyOnFailure").asBoolean(true)) {
                notifications.notify(flow.getId(), run.getId(), "error",
                        "Run #" + run.getId() + " (" + flow.getName() + ") en échec", run.getError(), webhook);
            } else if (status == RunStatus.SUCCEEDED && settings.path("notifyOnFinish").asBoolean(false)) {
                notifications.notify(flow.getId(), run.getId(), "success",
                        "Run #" + run.getId() + " (" + flow.getName() + ") terminé",
                        run.getStepsDone() + " steps exécutés", webhook);
            }
            bus.complete(run.getId());
        }
    }

    private String webhookOf(JsonNode definition) {
        return definition == null ? null : definition.path("settings").path("webhookUrl").asText(null);
    }

    private String callbackBase() {
        String base = props.callbackBase() == null || props.callbackBase().isBlank()
                ? "http://localhost:8080" : props.callbackBase();
        return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }
}
