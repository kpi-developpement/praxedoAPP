package com.kpi.praxedo.flow;

import com.fasterxml.jackson.databind.JsonNode;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record FlowRequest(
        @NotBlank String name,
        String description,
        @NotNull JsonNode definition
) {
}
