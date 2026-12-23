package com.kpi.praxedo.upload;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.springframework.core.io.FileSystemResource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.fasterxml.jackson.databind.JsonNode;
import com.kpi.praxedo.config.AppProperties;
import com.kpi.praxedo.run.Run;
import com.kpi.praxedo.run.RunRepository;
import com.kpi.praxedo.run.RunService;

/**
 * Lancement avec des fichiers : l'app envoie les fichiers choisis (dossier du PC de l'utilisateur),
 * le backend les garde le temps du run et dit lesquels ont déjà été envoyés par un run précédent de ce flow.
 */
@RestController
public class UploadController {

    private final UploadStore store;
    private final RunRepository runs;
    private final RunService runService;
    private final AppProperties props;

    public UploadController(UploadStore store, RunRepository runs, RunService runService, AppProperties props) {
        this.store = store;
        this.runs = runs;
        this.props = props;
        this.runService = runService;
    }

    /** Marge gardée libre sur le disque du serveur (vidéos, base de données). */
    private static final long DISK_MARGIN = 1024L * 1024 * 1024;

    /** Nouveau lot vide : l'app y envoie ensuite les fichiers un par un (un gros dossier ne passe pas en une requête). */
    @PostMapping("/api/flows/{flowId}/files/batch")
    public Map<String, Object> newBatch(@PathVariable Long flowId, @RequestBody(required = false) JsonNode body) throws IOException {
        long total = body == null ? 0 : body.path("totalBytes").asLong(0);
        long free = store.usableSpace();
        if (total > 0 && free - DISK_MARGIN < total) {
            throw new IllegalStateException(String.format(
                    "Pas assez de place sur le serveur : %d Mo à envoyer, %d Mo libres. Choisissez moins de fichiers "
                            + "ou libérez de la place sur le serveur.", total >> 20, Math.max(0, free - DISK_MARGIN) >> 20));
        }
        return Map.of("batchId", store.newBatch(), "freeBytes", free);
    }

    /** files[] et folders[] (dossier de chaque fichier, dans le même ordre). Avec batchId : ajoutés à ce lot. */
    @PostMapping(value = "/api/flows/{flowId}/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> upload(@PathVariable Long flowId,
                                      @RequestParam("files") List<MultipartFile> files,
                                      @RequestParam(value = "folders", required = false) List<String> folders,
                                      @RequestParam(value = "batchId", required = false) String batchId) throws IOException {
        long size = files.stream().mapToLong(MultipartFile::getSize).sum();
        if (store.usableSpace() - DISK_MARGIN < size) {
            throw new IllegalStateException("Pas assez de place sur le serveur pour garder ce fichier ("
                    + (size >> 20) + " Mo) : libérez de la place sur le serveur.");
        }
        String batch = batchId != null && !batchId.isBlank() ? batchId : store.newBatch();
        if (!store.hasBatch(batch)) {
            throw new IllegalArgumentException("Lot de fichiers inconnu ou expiré : recommencez « Préparer ».");
        }
        Map<String, List<Map<String, Object>>> history = history(flowId);
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = 0; i < files.size(); i++) {
            MultipartFile f = files.get(i);
            String folder = folders != null && i < folders.size() ? folders.get(i) : "";
            UploadStore.Saved saved = store.save(batch, clean(f.getOriginalFilename()), folder, f.getInputStream());
            Map<String, Object> item = new HashMap<>();
            item.put("id", saved.id());
            item.put("name", saved.name());
            item.put("folder", saved.folder());
            item.put("size", saved.size());
            item.put("sha256", saved.sha256());
            item.put("previous", history.getOrDefault(saved.sha256(), List.of()));
            out.add(item);
        }
        return Map.of("batchId", batch, "files", out);
    }

    /** Corps : { "batchId": "...", "fileIds": [...], "variables": {...} } */
    @PostMapping("/api/flows/{flowId}/runs/with-files")
    public Run start(@PathVariable Long flowId, @RequestBody JsonNode body) throws IOException {
        String batch = body.path("batchId").asText();
        List<UploadStore.Saved> chosen = new ArrayList<>();
        for (JsonNode id : body.path("fileIds")) {
            chosen.add(store.meta(batch, id.asText()));
        }
        Run run = runService.startWithFiles(flowId, body.get("variables"), batch, chosen);
        return run;
    }

    @GetMapping("/api/internal/uploads/{batch}/{id}")
    public ResponseEntity<FileSystemResource> file(@PathVariable String batch, @PathVariable String id,
                                                   @RequestHeader(name = "X-Worker-Token", required = false) String token) {
        String expected = props.workerToken();
        if (expected != null && !expected.isBlank()
                && !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                (token == null ? "" : token).getBytes(StandardCharsets.UTF_8))) {
            throw new SecurityException("Token worker invalide");
        }
        Path file = store.file(batch, id);
        if (!Files.isRegularFile(file)) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).body(new FileSystemResource(file));
    }

    /** sha256 -> envois précédents de ce flow (run, date, résultat), d'après le résultat de chaque fichier. */
    private Map<String, List<Map<String, Object>>> history(Long flowId) {
        Map<String, List<Map<String, Object>>> out = new HashMap<>();
        for (Run run : runs.findTop100ByFlowIdOrderByIdDesc(flowId)) {
            JsonNode items = run.getOutput() == null ? null : run.getOutput().get("items");
            if (items == null || !items.isArray()) {
                continue;
            }
            for (JsonNode it : items) {
                String sha = it.path("sha256").asText("");
                if (sha.isEmpty()) {
                    continue;
                }
                Map<String, Object> h = new HashMap<>();
                h.put("runId", run.getId());
                h.put("at", String.valueOf(run.getCreatedAt()));
                h.put("status", it.path("status").asText());
                out.computeIfAbsent(sha, k -> new ArrayList<>()).add(h);
            }
        }
        return out;
    }

    private static String clean(String name) {
        String n = name == null ? "fichier" : name.replace('\\', '/');
        n = n.substring(n.lastIndexOf('/') + 1);
        return n.isBlank() ? "fichier" : n;
    }
}
