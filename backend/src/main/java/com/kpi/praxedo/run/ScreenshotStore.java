package com.kpi.praxedo.run;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

import com.kpi.praxedo.config.AppProperties;

/** Garde les captures d'écran envoyées par le worker sur disque (dataDir/screenshots/run-{id}/). */
@Component
public class ScreenshotStore {

    private static final Pattern SAFE_NAME = Pattern.compile("^[a-f0-9-]{36}\\.jpg$");

    private final Path root;

    public ScreenshotStore(AppProperties props) {
        String dir = props.dataDir() == null || props.dataDir().isBlank() ? "./data" : props.dataDir();
        this.root = Path.of(dir, "screenshots").toAbsolutePath().normalize();
    }

    public String save(Long runId, String base64) {
        if (base64 == null || base64.isBlank()) {
            return null;
        }
        try {
            byte[] bytes = Base64.getDecoder().decode(base64);
            Path dir = root.resolve("run-" + runId);
            Files.createDirectories(dir);
            String name = UUID.randomUUID() + ".jpg";
            Files.write(dir.resolve(name), bytes);
            return name;
        } catch (IOException | IllegalArgumentException e) {
            return null;
        }
    }

    public Path resolve(Long runId, String name) {
        if (!SAFE_NAME.matcher(name).matches()) {
            throw new IllegalArgumentException("Nom de fichier invalide");
        }
        return root.resolve("run-" + runId).resolve(name);
    }
}
