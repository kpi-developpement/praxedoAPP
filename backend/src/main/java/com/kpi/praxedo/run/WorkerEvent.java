package com.kpi.praxedo.run;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Événement envoyé par le worker pendant une exécution.
 * type = log | status | data | notify
 */
public record WorkerEvent(
        String type,
        String level,
        String stepId,
        String stepType,
        String message,
        String screenshot,
        String status,
        String error,
        Integer stepsDone,
        String title,
        String state,
        Integer ms,
        JsonNode datasets,
        JsonNode variables,
        JsonNode heals,
        JsonNode items
) {
}
