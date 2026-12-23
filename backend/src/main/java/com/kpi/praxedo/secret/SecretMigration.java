package com.kpi.praxedo.secret;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kpi.praxedo.flow.Flow;
import com.kpi.praxedo.flow.FlowRepository;
import com.kpi.praxedo.flow.FlowValidator;

/**
 * Au démarrage, remet en ordre les flows déjà enregistrés par une ancienne version :
 * mots de passe en clair -> chiffrés, page de départ avec un titre collé derrière l'adresse -> adresse seule.
 */
@Component
@Order(100)
public class SecretMigration implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(SecretMigration.class);

    private final FlowRepository flows;
    private final FlowSecrets secrets;

    public SecretMigration(FlowRepository flows, FlowSecrets secrets) {
        this.flows = flows;
        this.secrets = secrets;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        int fixed = 0;
        for (Flow flow : flows.findAll()) {
            if (flow.getDefinition() == null || !flow.getDefinition().isObject()) {
                continue;
            }
            ObjectNode def = ((ObjectNode) flow.getDefinition()).deepCopy();
            boolean changed = secrets.protect(def, flow.getDefinition());
            if (def.hasNonNull("startUrl")) {
                String clean = FlowValidator.cleanUrl(def.get("startUrl").asText());
                if (!clean.equals(def.get("startUrl").asText())) {
                    def.put("startUrl", clean);
                    changed = true;
                }
            }
            if (changed) {
                flow.setDefinition(def);
                flows.save(flow);
                fixed++;
            }
        }
        if (fixed > 0) {
            log.info("{} flow(s) mis à jour (mots de passe chiffrés, page de départ nettoyée)", fixed);
        }
    }
}
