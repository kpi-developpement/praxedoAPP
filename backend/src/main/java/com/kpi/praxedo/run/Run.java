package com.kpi.praxedo.run;

import java.time.Instant;

import com.fasterxml.jackson.databind.JsonNode;
import com.kpi.praxedo.config.JsonNodeConverter;

import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;

/** Une exécution d'un flow. "output" contient les datasets extraits (tables, listes) et les variables finales. */
@Entity
@Table(name = "runs")
public class Run {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long flowId;

    private String flowName;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private RunStatus status = RunStatus.QUEUED;

    @Column(columnDefinition = "TEXT")
    @Convert(converter = JsonNodeConverter.class)
    private JsonNode variables;

    @Column(columnDefinition = "TEXT")
    @Convert(converter = JsonNodeConverter.class)
    private JsonNode output;

    @Column(length = 4000)
    private String error;

    private int stepsDone;

    /** Clé de la vue en direct (WebSocket du worker). */
    private String liveKey;

    /** Step en cours d'exécution (vue en direct). */
    private String currentStepId;

    /**
     * Boolean (et pas boolean) : la colonne doit pouvoir être ajoutée à une table qui contient déjà des runs.
     * Un "boolean not null" sans valeur par défaut fait échouer la mise à jour du schéma sur PostgreSQL.
     */
    private Boolean paused;

    private Instant createdAt;
    private Instant startedAt;
    private Instant finishedAt;

    @PrePersist
    void onCreate() {
        createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public Long getFlowId() { return flowId; }
    public void setFlowId(Long flowId) { this.flowId = flowId; }
    public String getFlowName() { return flowName; }
    public void setFlowName(String flowName) { this.flowName = flowName; }
    public RunStatus getStatus() { return status; }
    public void setStatus(RunStatus status) { this.status = status; }
    public JsonNode getVariables() { return variables; }
    public void setVariables(JsonNode variables) { this.variables = variables; }
    public JsonNode getOutput() { return output; }
    public void setOutput(JsonNode output) { this.output = output; }
    public String getError() { return error; }
    public void setError(String error) {
        this.error = error != null && error.length() > 4000 ? error.substring(0, 4000) : error;
    }
    public int getStepsDone() { return stepsDone; }
    public void setStepsDone(int stepsDone) { this.stepsDone = stepsDone; }
    public String getLiveKey() { return liveKey; }
    public void setLiveKey(String liveKey) { this.liveKey = liveKey; }
    public String getCurrentStepId() { return currentStepId; }
    public void setCurrentStepId(String currentStepId) { this.currentStepId = currentStepId; }
    public boolean isPaused() { return Boolean.TRUE.equals(paused); }
    public void setPaused(boolean paused) { this.paused = paused; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getStartedAt() { return startedAt; }
    public void setStartedAt(Instant startedAt) { this.startedAt = startedAt; }
    public Instant getFinishedAt() { return finishedAt; }
    public void setFinishedAt(Instant finishedAt) { this.finishedAt = finishedAt; }
}
