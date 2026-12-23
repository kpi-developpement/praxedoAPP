package com.kpi.praxedo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import com.kpi.praxedo.media.VideoStore;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:video;DB_CLOSE_DELAY=-1",
        "app.worker-token=secret",
        "app.data-dir=target/test-video",
        "app.video-keep=2",
        "app.seed-demo=false"
})
@AutoConfigureMockMvc
class VideoTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    VideoStore store;

    @Test
    void uploadNeedsTokenThenServesWithRange() throws Exception {
        byte[] video = "fake-webm-content-0123456789".getBytes();
        mvc.perform(post("/api/internal/runs/901/video").content(video)).andExpect(status().isForbidden());
        mvc.perform(post("/api/internal/runs/901/video").header("X-Worker-Token", "secret").content(video))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/runs/901/video")).andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "video/webm"));
        mvc.perform(get("/api/runs/901/video").header("Range", "bytes=0-3"))
                .andExpect(status().isPartialContent());
        mvc.perform(get("/api/runs/902/video")).andExpect(status().isNotFound());

        mvc.perform(post("/api/internal/flows/7/recording").header("X-Worker-Token", "secret").content(video))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/flows/7/recording")).andExpect(status().isOk());
    }

    @Test
    void keepsOnlyNewestRunVideos() throws Exception {
        // dossier vide au départ : les vidéos de l'autre test ne doivent pas compter dans la limite
        org.springframework.util.FileSystemUtils.deleteRecursively(Path.of("target/test-video/videos"));
        long now = System.currentTimeMillis();
        for (long id = 1; id <= 4; id++) {
            store.save(store.runVideo(id), new ByteArrayInputStream(("v" + id).getBytes()));
            Files.setLastModifiedTime(store.runVideo(id), FileTime.fromMillis(now - (10 - id) * 60_000));
        }
        store.save(store.flowRecording(3L), new ByteArrayInputStream("rec".getBytes()));
        store.cleanup();
        assertThat(Files.exists(store.runVideo(1L))).isFalse();
        assertThat(Files.exists(store.runVideo(2L))).isFalse();
        assertThat(Files.exists(store.runVideo(3L))).isTrue();
        assertThat(Files.exists(store.runVideo(4L))).isTrue();
        assertThat(Files.exists(store.flowRecording(3L))).isTrue();
        try (var s = Files.list(Path.of("target/test-video/videos"))) {
            assertThat(s.noneMatch(p -> p.toString().endsWith(".part"))).isTrue();
        }
    }
}
