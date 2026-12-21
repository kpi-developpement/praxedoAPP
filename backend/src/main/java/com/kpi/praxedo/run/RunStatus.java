package com.kpi.praxedo.run;

public enum RunStatus {
    QUEUED, RUNNING, SUCCEEDED, FAILED, STOPPED;

    public boolean isFinished() {
        return this == SUCCEEDED || this == FAILED || this == STOPPED;
    }
}
