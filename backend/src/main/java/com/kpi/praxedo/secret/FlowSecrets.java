package com.kpi.praxedo.secret;

import java.util.Iterator;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * Variables secrètes des flows (mots de passe) : chiffrées en base, jamais renvoyées en clair à l'app,
 * déchiffrées seulement au moment d'envoyer le flow au worker.
 * Une variable est secrète si elle est listée dans definition.secrets, ou si son nom le dit (password, motDePasse, mdp...).
 */
@Component
public class FlowSecrets {

    public static final String MASK = "••••••••";
    private static final Pattern SECRET_NAME = Pattern.compile("(pass|pwd|mdp|motdepasse|secret|token|apikey|api_key)",
            Pattern.CASE_INSENSITIVE);

    private final SecretBox box;

    public FlowSecrets(SecretBox box) {
        this.box = box;
    }

    public static boolean isSecret(String name, JsonNode definition) {
        JsonNode list = definition == null ? null : definition.get("secrets");
        if (list != null && list.isArray()) {
            for (JsonNode n : list) {
                if (name.equals(n.asText())) {
                    return true;
                }
            }
        }
        return SECRET_NAME.matcher(name).find();
    }

    /**
     * Prépare une définition pour la base : chaque secret tapé en clair est chiffré ; « •••••••• » (valeur masquée
     * renvoyée par l'app) garde la valeur déjà enregistrée. Renvoie true si quelque chose a changé.
     */
    public boolean protect(ObjectNode definition, JsonNode previous) {
        JsonNode vars = definition.get("variables");
        if (vars == null || !vars.isObject()) {
            return false;
        }
        JsonNode oldVars = previous == null ? null : previous.get("variables");
        boolean changed = false;
        for (Iterator<Map.Entry<String, JsonNode>> it = vars.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> e = it.next();
            if (!isSecret(e.getKey(), definition) || !e.getValue().isTextual()) {
                continue;
            }
            String v = e.getValue().asText();
            if (v.isEmpty() || SecretBox.isEncrypted(v)) {
                continue;
            }
            if (MASK.equals(v)) {
                JsonNode old = oldVars == null ? null : oldVars.get(e.getKey());
                ((ObjectNode) vars).put(e.getKey(), old != null && old.isTextual() ? old.asText() : "");
            } else {
                ((ObjectNode) vars).put(e.getKey(), box.encrypt(v));
            }
            changed = true;
        }
        return changed;
    }

    /** Copie des variables avec les secrets déchiffrés : seulement pour le worker. */
    public void reveal(ObjectNode vars) {
        for (Iterator<Map.Entry<String, JsonNode>> it = vars.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> e = it.next();
            if (e.getValue().isTextual() && SecretBox.isEncrypted(e.getValue().asText())) {
                e.setValue(vars.textNode(box.decrypt(e.getValue().asText())));
            }
        }
    }

    /** Variables gardées avec un run : les secrets sont masqués. */
    public ObjectNode masked(ObjectNode vars, JsonNode definition) {
        ObjectNode copy = vars.deepCopy();
        for (Iterator<Map.Entry<String, JsonNode>> it = copy.fields(); it.hasNext(); ) {
            Map.Entry<String, JsonNode> e = it.next();
            if (isSecret(e.getKey(), definition) && e.getValue().isTextual() && !e.getValue().asText().isEmpty()) {
                e.setValue(copy.textNode(MASK));
            }
        }
        return copy;
    }
}
