package com.kpi.praxedo.flow;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kpi.praxedo.config.AppProperties;

/**
 * Flows prêts à l'emploi (resources/templates/*.json) : chacun est créé une seule fois.
 * S'il est supprimé ensuite, il ne revient pas (un repère est gardé dans le dossier de données).
 */
@Component
@Order(50)
public class TemplateSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(TemplateSeeder.class);

    private final FlowRepository repository;
    private final FlowService service;
    private final ObjectMapper mapper;
    private final Path markers;

    public TemplateSeeder(FlowRepository repository, FlowService service, ObjectMapper mapper, AppProperties props) {
        this.repository = repository;
        this.service = service;
        this.mapper = mapper;
        String dir = props.dataDir() == null || props.dataDir().isBlank() ? "./data" : props.dataDir();
        this.markers = Path.of(dir, "templates");
    }

    @Override
    public void run(ApplicationArguments args) throws IOException {
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath:templates/*.json");
        Files.createDirectories(markers);
        for (Resource file : files) {
            JsonNode tpl;
            try (InputStream in = file.getInputStream()) {
                tpl = mapper.readTree(in);
            }
            String id = tpl.path("templateId").asText();
            Path marker = markers.resolve(id.replaceAll("[^a-zA-Z0-9-]", "_") + ".created");
            if (!id.isBlank()) {
                upgradeExisting(id, (ObjectNode) tpl.get("definition"));
            }
            if (id.isBlank() || Files.exists(marker)) {
                continue;
            }
            boolean exists = repository.findAll().stream()
                    .anyMatch(f -> id.equals(f.getDefinition() == null ? null : f.getDefinition().path("templateId").asText(null)));
            if (!exists) {
                ObjectNode def = ((ObjectNode) tpl.get("definition")).deepCopy();
                def.put("templateId", id);
                service.create(new FlowRequest(tpl.path("name").asText(id), tpl.path("description").asText(null), def));
                log.info("Flow prêt à l'emploi créé : {}", tpl.path("name").asText(id));
            }
            Files.writeString(marker, "créé");
        }
    }

    /** Ajoute aux flows déjà créés depuis ce modèle ce qu'une nouvelle version apporte (noms des champs,
     *  réglages), sans rien remplacer de ce que l'utilisateur a changé (steps, variables, mots de passe). */
    void upgradeExisting(String id, ObjectNode template) {
        for (Flow flow : repository.findAll()) {
            JsonNode current = flow.getDefinition();
            if (current == null || !current.isObject() || !id.equals(current.path("templateId").asText(null))) {
                continue;
            }
            ObjectNode def = ((ObjectNode) current).deepCopy();
            boolean changed = false;
            for (String key : new String[] {"variableLabels", "variableHelp", "optionalVariables"}) {
                if (!def.has(key) && template.has(key)) {
                    def.set(key, template.get(key).deepCopy());
                    changed = true;
                }
            }
            if (template.path("settings").isObject()) {
                ObjectNode settings = def.path("settings").isObject() ? (ObjectNode) def.get("settings") : def.putObject("settings");
                var names = template.get("settings").fieldNames();
                while (names.hasNext()) {
                    String k = names.next();
                    if (!settings.has(k)) {
                        settings.set(k, template.get("settings").get(k).deepCopy());
                        changed = true;
                    }
                }
            }
            if (template.path("variables").isObject()) {
                ObjectNode vars = def.path("variables").isObject() ? (ObjectNode) def.get("variables") : def.putObject("variables");
                var names = template.get("variables").fieldNames();
                while (names.hasNext()) {
                    String k = names.next();
                    if (!vars.has(k)) {
                        vars.set(k, template.get("variables").get(k).deepCopy());
                        changed = true;
                    }
                }
            }
            if (changed) {
                flow.setDefinition(def);
                repository.save(flow);
                log.info("Flow « {} » mis à jour depuis son modèle", flow.getName());
            }
        }
    }
}
