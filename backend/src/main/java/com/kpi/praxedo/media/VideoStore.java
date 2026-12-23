package com.kpi.praxedo.media;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.kpi.praxedo.config.AppProperties;

/**
 * Vidéos des runs et des enregistrements, sur disque dans dataDir/videos (volume Docker du backend,
 * donc elles survivent à un « docker compose up --build »).
 * Pour ne pas remplir le disque : on garde au plus {@code keep} vidéos de runs et {@code maxMb} Mo au total,
 * les plus anciennes sont supprimées en premier. La vidéo d'enregistrement d'un flow est remplacée à chaque nouvel
 * enregistrement.
 */
@Component
public class VideoStore {

    private final Path root;
    private final int keep;
    private final long maxBytes;
    private final long maxUpload;

    public VideoStore(AppProperties props,
                      @Value("${app.video-keep:40}") int keep,
                      @Value("${app.video-max-mb:2000}") long maxMb,
                      @Value("${app.video-max-upload-mb:300}") long maxUploadMb) {
        String dir = props.dataDir() == null || props.dataDir().isBlank() ? "./data" : props.dataDir();
        this.root = Path.of(dir, "videos").toAbsolutePath().normalize();
        this.keep = Math.max(1, keep);
        this.maxBytes = Math.max(50, maxMb) * 1024 * 1024;
        this.maxUpload = Math.max(1, maxUploadMb) * 1024 * 1024;
    }

    public Path runVideo(Long runId) {
        return root.resolve("run-" + runId + ".webm");
    }

    public Path flowRecording(Long flowId) {
        return root.resolve("flow-" + flowId + "-recording.webm");
    }

    /** Écrit le flux dans {@code target} (via un fichier temporaire), puis applique la rétention. */
    public void save(Path target, InputStream in) throws IOException {
        Files.createDirectories(root);
        Path tmp = Files.createTempFile(root, "upload-", ".part");
        try {
            long copied = copyLimited(in, tmp);
            if (copied == 0) {
                throw new IOException("Vidéo vide");
            }
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
        cleanup();
    }

    private long copyLimited(InputStream in, Path tmp) throws IOException {
        long total = 0;
        byte[] buf = new byte[64 * 1024];
        try (var out = Files.newOutputStream(tmp)) {
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > maxUpload) {
                    throw new IOException("Vidéo trop grande");
                }
                out.write(buf, 0, n);
            }
        }
        return total;
    }

    /** Supprime les vidéos de runs les plus anciennes au-delà des limites. */
    public synchronized void cleanup() {
        if (!Files.isDirectory(root)) {
            return;
        }
        List<Path> all = new ArrayList<>();
        try (Stream<Path> files = Files.list(root)) {
            files.filter(p -> p.getFileName().toString().endsWith(".webm")).forEach(all::add);
        } catch (IOException e) {
            return;
        }
        all.sort(Comparator.comparingLong(VideoStore::modified).reversed());
        long total = 0;
        int runCount = 0;
        for (Path p : all) {
            boolean isRun = p.getFileName().toString().startsWith("run-");
            long size = size(p);
            if (isRun) {
                runCount++;
            }
            if ((isRun && runCount > keep) || total + size > maxBytes) {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // tant pis, on réessaiera au prochain upload
                }
                continue;
            }
            total += size;
        }
    }

    public void deleteRun(Long runId) {
        try {
            Files.deleteIfExists(runVideo(runId));
        } catch (IOException ignored) {
            // rien
        }
    }

    private static long modified(Path p) {
        try {
            return Files.getLastModifiedTime(p).toMillis();
        } catch (IOException e) {
            return 0;
        }
    }

    private static long size(Path p) {
        try {
            return Files.size(p);
        } catch (IOException e) {
            return 0;
        }
    }
}
