package com.kpi.praxedo.upload;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.springframework.stereotype.Component;
import org.springframework.util.FileSystemUtils;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kpi.praxedo.config.AppProperties;

/**
 * Fichiers choisis par l'utilisateur au lancement d'un run (ex : les Excel d'un dossier de son PC).
 * Gardés dans dataDir/uploads/{lot}/ le temps du run, puis supprimés : à la fin du run, et dans tous les cas
 * après 24 h (lots abandonnés, redémarrage...).
 */
@Component
public class UploadStore {

    private static final Pattern ID = Pattern.compile("^[a-f0-9-]{36}$");
    private static final Duration MAX_AGE = Duration.ofHours(24);

    private final Path root;
    private final ObjectMapper mapper;
    private final Map<Long, String> batchOfRun = new ConcurrentHashMap<>();

    public UploadStore(AppProperties props, ObjectMapper mapper) {
        String dir = props.dataDir() == null || props.dataDir().isBlank() ? "./data" : props.dataDir();
        this.root = Path.of(dir, "uploads").toAbsolutePath().normalize();
        this.mapper = mapper;
    }

    public record Saved(String id, String name, String folder, long size, String sha256) {
    }

    /** Le lot existe (pour y ajouter les fichiers envoyés un par un). */
    public boolean hasBatch(String batch) {
        return batch != null && ID.matcher(batch).matches() && Files.isDirectory(root.resolve(batch));
    }

    /** Place libre là où les fichiers sont gardés. */
    public long usableSpace() {
        try {
            Files.createDirectories(root);
            return Files.getFileStore(root).getUsableSpace();
        } catch (IOException e) {
            return Long.MAX_VALUE;
        }
    }

    public String newBatch() throws IOException {
        cleanupOld();
        String id = UUID.randomUUID().toString();
        Files.createDirectories(root.resolve(id));
        return id;
    }

    public Saved save(String batch, String name, String folder, InputStream in) throws IOException {
        String id = UUID.randomUUID().toString();
        Path dir = batchDir(batch);
        Path file = dir.resolve(id + ".bin");
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        long size;
        try (DigestInputStream din = new DigestInputStream(in, sha)) {
            size = Files.copy(din, file);
        }
        Saved saved = new Saved(id, name, folder, size, HexFormat.of().formatHex(sha.digest()));
        ObjectNode meta = mapper.createObjectNode();
        meta.put("name", name).put("folder", folder).put("size", size).put("sha256", saved.sha256());
        Files.writeString(dir.resolve(id + ".json"), meta.toString());
        return saved;
    }

    public Saved meta(String batch, String id) throws IOException {
        Path dir = batchDir(batch);
        if (!ID.matcher(id).matches() || !Files.exists(dir.resolve(id + ".json"))) {
            throw new IllegalArgumentException("Fichier inconnu");
        }
        var m = mapper.readTree(Files.readString(dir.resolve(id + ".json")));
        return new Saved(id, m.path("name").asText(), m.path("folder").asText(), m.path("size").asLong(), m.path("sha256").asText());
    }

    public Path file(String batch, String id) {
        if (!ID.matcher(id).matches()) {
            throw new IllegalArgumentException("Fichier inconnu");
        }
        return batchDir(batch).resolve(id + ".bin");
    }

    public void attach(Long runId, String batch) {
        batchOfRun.put(runId, batch);
    }

    /** Fin du run : les copies des fichiers ne servent plus. */
    public void runFinished(Long runId) {
        String batch = batchOfRun.remove(runId);
        if (batch != null) {
            delete(batch);
        }
    }

    public void delete(String batch) {
        try {
            FileSystemUtils.deleteRecursively(batchDir(batch));
        } catch (IOException | IllegalArgumentException ignored) {
            // déjà supprimé
        }
    }

    public void cleanupOld() {
        if (!Files.isDirectory(root)) {
            return;
        }
        Instant limit = Instant.now().minus(MAX_AGE);
        try (Stream<Path> dirs = Files.list(root)) {
            dirs.filter(p -> {
                try {
                    return Files.getLastModifiedTime(p).toInstant().isBefore(limit);
                } catch (IOException e) {
                    return false;
                }
            }).forEach(p -> {
                try {
                    FileSystemUtils.deleteRecursively(p);
                } catch (IOException ignored) {
                    // on réessaiera
                }
            });
        } catch (IOException ignored) {
            // rien
        }
    }

    private Path batchDir(String batch) {
        if (batch == null || !ID.matcher(batch).matches()) {
            throw new IllegalArgumentException("Lot de fichiers inconnu");
        }
        return root.resolve(batch);
    }
}
