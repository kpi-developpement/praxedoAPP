package com.kpi.praxedo.media;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.core.io.FileSystemResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import com.kpi.praxedo.config.AppProperties;

/** Réception (worker → backend, protégée par X-Worker-Token) et lecture (UI) des vidéos. */
@RestController
public class VideoController {

    private static final MediaType WEBM = MediaType.parseMediaType("video/webm");

    private final VideoStore store;
    private final AppProperties props;

    public VideoController(VideoStore store, AppProperties props) {
        this.store = store;
        this.props = props;
    }

    @PostMapping("/api/internal/runs/{id}/video")
    public ResponseEntity<Void> uploadRun(@PathVariable Long id,
                                          @RequestHeader(name = "X-Worker-Token", required = false) String token,
                                          HttpServletRequest request) throws IOException {
        checkToken(token);
        store.save(store.runVideo(id), request.getInputStream());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/internal/flows/{id}/recording")
    public ResponseEntity<Void> uploadRecording(@PathVariable Long id,
                                                @RequestHeader(name = "X-Worker-Token", required = false) String token,
                                                HttpServletRequest request) throws IOException {
        checkToken(token);
        store.save(store.flowRecording(id), request.getInputStream());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/runs/{id}/video")
    public ResponseEntity<FileSystemResource> runVideo(@PathVariable Long id) {
        return serve(store.runVideo(id));
    }

    @GetMapping("/api/flows/{id}/recording")
    public ResponseEntity<FileSystemResource> flowRecording(@PathVariable Long id) {
        return serve(store.flowRecording(id));
    }

    private ResponseEntity<FileSystemResource> serve(Path file) {
        if (!Files.isRegularFile(file)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
        }
        // FileSystemResource : Spring gère les requêtes Range (avance rapide dans la vidéo).
        return ResponseEntity.ok().contentType(WEBM).cacheControl(CacheControl.noCache())
                .body(new FileSystemResource(file));
    }

    private void checkToken(String token) {
        String expected = props.workerToken();
        if (expected != null && !expected.isBlank()) {
            byte[] a = expected.getBytes(StandardCharsets.UTF_8);
            byte[] b = (token == null ? "" : token).getBytes(StandardCharsets.UTF_8);
            if (!MessageDigest.isEqual(a, b)) {
                throw new SecurityException("Token worker invalide");
            }
        }
    }
}
