package com.kpi.praxedo.run;

import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;

@Entity
@Table(name = "run_logs", indexes = @Index(name = "idx_run_logs_run", columnList = "runId"))
public class RunLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long runId;

    private Instant ts;

    private String level;
    private String stepId;
    private String stepType;

    @Column(length = 4000)
    private String message;

    /** Nom du fichier de capture d'écran, s'il y en a une. */
    private String screenshot;

    public Long getId() { return id; }
    public Long getRunId() { return runId; }
    public void setRunId(Long runId) { this.runId = runId; }
    public Instant getTs() { return ts; }
    public void setTs(Instant ts) { this.ts = ts; }
    public String getLevel() { return level; }
    public void setLevel(String level) { this.level = level; }
    public String getStepId() { return stepId; }
    public void setStepId(String stepId) { this.stepId = stepId; }
    public String getStepType() { return stepType; }
    public void setStepType(String stepType) { this.stepType = stepType; }
    public String getMessage() { return message; }
    public void setMessage(String message) {
        this.message = message != null && message.length() > 4000 ? message.substring(0, 4000) : message;
    }
    public String getScreenshot() { return screenshot; }
    public void setScreenshot(String screenshot) { this.screenshot = screenshot; }
}
