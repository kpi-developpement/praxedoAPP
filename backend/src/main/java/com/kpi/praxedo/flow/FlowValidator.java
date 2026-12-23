package com.kpi.praxedo.flow;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * Validation structurelle d'une définition de flow.
 * Vérifie les types de steps, les champs obligatoires, et donne un id à chaque step qui n'en a pas.
 * Le worker refait une validation complète (Pydantic) avant chaque exécution.
 */
@Component
public class FlowValidator {

    public static final Set<String> STEP_TYPES = Set.of(
            "navigate", "click", "type", "select", "press", "hover", "scroll",
            "wait", "waitFor", "extract", "extractTable", "extractList",
            "setVariable", "screenshot", "refresh", "script", "notify",
            "loop", "if", "break", "assert", "upload");

    private static final Set<String> NEEDS_SELECTOR = Set.of(
            "click", "type", "select", "hover", "waitFor", "extract", "extractTable", "extractList", "upload");

    public static final Set<String> ERROR_ACTIONS = Set.of("retry", "skip", "stop");

    /** Valide la définition et la normalise (ids manquants). Lève IllegalArgumentException si invalide. */
    /** « https://site/page Titre de la page » (titre collé avec l'adresse) devient « https://site/page ». */
    public static String cleanUrl(String url) {
        String u = url == null ? "" : url.strip();
        if (u.regionMatches(true, 0, "http", 0, 4)) {
            int sp = u.indexOf(' ');
            int tab = u.indexOf('\t');
            int cut = sp < 0 ? tab : (tab < 0 ? sp : Math.min(sp, tab));
            if (cut > 0) {
                u = u.substring(0, cut);
            }
        }
        return u;
    }

    public JsonNode validateAndNormalize(JsonNode definition) {
        if (definition == null || !definition.isObject()) {
            throw new IllegalArgumentException("definition doit être un objet JSON");
        }
        ObjectNode def = ((ObjectNode) definition).deepCopy();
        if (def.hasNonNull("startUrl")) {
            def.put("startUrl", cleanUrl(def.get("startUrl").asText()));
        }
        if (!def.has("steps")) {
            def.putArray("steps");
        }
        if (!def.get("steps").isArray()) {
            throw new IllegalArgumentException("definition.steps doit être une liste");
        }
        List<String> errors = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        checkSteps((ArrayNode) def.get("steps"), "steps", errors, ids);

        JsonNode rules = def.get("errorRules");
        if (rules != null && !rules.isNull()) {
            if (!rules.isArray()) {
                errors.add("errorRules doit être une liste");
            } else {
                for (int i = 0; i < rules.size(); i++) {
                    JsonNode then = rules.get(i).get("then");
                    if (then != null && !ERROR_ACTIONS.contains(then.asText())) {
                        errors.add("errorRules[" + i + "].then doit être retry, skip ou stop");
                    }
                }
            }
        }
        if (!errors.isEmpty()) {
            throw new IllegalArgumentException(String.join("; ", errors));
        }
        return def;
    }

    private void checkSteps(ArrayNode steps, String path, List<String> errors, Set<String> ids) {
        for (int i = 0; i < steps.size(); i++) {
            String p = path + "[" + i + "]";
            JsonNode node = steps.get(i);
            if (!node.isObject()) {
                errors.add(p + " doit être un objet");
                continue;
            }
            ObjectNode step = (ObjectNode) node;
            String type = step.path("type").asText("");
            if (!STEP_TYPES.contains(type)) {
                errors.add(p + ": type inconnu '" + type + "'");
                continue;
            }
            String id = step.path("id").asText("");
            if (id.isBlank() || ids.contains(id)) {
                id = UUID.randomUUID().toString().substring(0, 8);
                step.put("id", id);
            }
            ids.add(id);

            if (NEEDS_SELECTOR.contains(type) && step.path("selector").asText("").isBlank()) {
                errors.add(p + " (" + type + "): selector obligatoire");
            }
            if (type.equals("navigate") && step.path("url").asText("").isBlank()) {
                errors.add(p + " (navigate): url obligatoire");
            }
            if (type.equals("loop")) {
                childList(step, "steps", p, errors, ids);
            }
            if (type.equals("if")) {
                if (!step.has("condition")) {
                    errors.add(p + " (if): condition obligatoire");
                }
                childList(step, "then", p, errors, ids);
                childList(step, "else", p, errors, ids);
            }
        }
    }

    private void childList(ObjectNode step, String field, String p, List<String> errors, Set<String> ids) {
        JsonNode child = step.get(field);
        if (child == null || child.isNull()) {
            step.putArray(field);
            return;
        }
        if (!child.isArray()) {
            errors.add(p + "." + field + " doit être une liste");
            return;
        }
        checkSteps((ArrayNode) child, p + "." + field, errors, ids);
    }
}
