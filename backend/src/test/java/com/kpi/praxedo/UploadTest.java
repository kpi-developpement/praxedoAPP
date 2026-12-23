package com.kpi.praxedo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kpi.praxedo.flow.Flow;
import com.kpi.praxedo.flow.FlowRepository;
import com.kpi.praxedo.worker.WorkerClient;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:upload;DB_CLOSE_DELAY=-1",
        "app.worker-token=secret",
        "app.callback-base=http://backend:8080",
        "app.data-dir=target/test-upload-${random.uuid}",
        "app.seed-demo=false"
})
@AutoConfigureMockMvc
class UploadTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired FlowRepository flows;
    @MockitoBean WorkerClient worker;
    @Autowired com.kpi.praxedo.config.AppProperties props;

    private Flow template() {
        return flows.findAll().stream()
                .filter(f -> "mig-dashboard-zouheir".equals(f.getDefinition().path("templateId").asText()))
                .findFirst().orElseThrow();
    }

    @Test
    void templateIsReadyWithEmptyLoginAndTheCertificateExceptionForItsSiteOnly() {
        JsonNode def = template().getDefinition();
        assertThat(def.at("/variables/identifiant").asText()).isEmpty();
        assertThat(def.at("/variables/motDePasse").asText()).isEmpty();
        assertThat(def.at("/settings/allowInvalidCertHosts").toString()).isEqualTo("[\"mig-dashboard.kyntus.fr\"]");
        assertThat(def.at("/fileInput/folders")).hasSize(9);
    }

    @Autowired com.kpi.praxedo.flow.TemplateSeeder seeder;

    @Test
    void filesAreSentOneByOneIntoTheSameBatchAndAFullDiskIsSaidClearly() throws Exception {
        Long flowId = template().getId();
        String batch = mapper.readTree(mvc.perform(post("/api/flows/" + flowId + "/files/batch")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"totalBytes\":1000}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("batchId").asText();
        for (String n : List.of("un.xlsx", "deux.xlsx")) {
            MockMultipartFile f = new MockMultipartFile("files", n, "application/octet-stream", ("PK " + n).getBytes());
            mvc.perform(multipart("/api/flows/" + flowId + "/files").file(f).param("folders", "SAV").param("batchId", batch))
                    .andExpect(status().isOk());
        }
        try (var list = Files.list(Path.of(props.dataDir(), "uploads", batch))) {
            assertThat(list.filter(p -> p.toString().endsWith(".bin")).count()).isEqualTo(2);
        }
        // lot inconnu : refus clair, rien n'est gardé
        MockMultipartFile f = new MockMultipartFile("files", "x.xlsx", "application/octet-stream", "PK".getBytes());
        String err = mvc.perform(multipart("/api/flows/" + flowId + "/files").file(f).param("batchId", "00000000-0000-0000-0000-000000000000"))
                .andExpect(status().isBadRequest()).andReturn().getResponse().getContentAsString();
        assertThat(err).contains("Préparer");
        // plus de place sur le disque que ce qu'on veut envoyer : dit avant d'envoyer quoi que ce soit
        String full = mvc.perform(post("/api/flows/" + flowId + "/files/batch")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"totalBytes\":" + Long.MAX_VALUE / 2 + "}"))
                .andExpect(status().isConflict()).andReturn().getResponse().getContentAsString();
        assertThat(full).contains("Pas assez de place");
    }

    @Test
    void anOlderCopyOfTheTemplateGetsTheNewFieldsWithoutLosingWhatTheUserChanged() throws Exception {
        // flow créé par la version d'avant : pas de noms de champs, identifiant déjà rempli, un réglage changé
        com.fasterxml.jackson.databind.node.ObjectNode old = (com.fasterxml.jackson.databind.node.ObjectNode) mapper.readTree("""
                {"templateId":"mig-dashboard-zouheir","startUrl":"https://mig-dashboard.kyntus.fr/",
                 "variables":{"identifiant":"ouail","motDePasse":""},
                 "settings":{"defaultDelayMs":900},"steps":[]}""");
        Flow f = new Flow();
        f.setName("Ancienne copie");
        f.setDefinition(old);
        f = flows.save(f);

        seeder.run(null);

        JsonNode def = flows.findById(f.getId()).orElseThrow().getDefinition();
        assertThat(def.at("/variableLabels/motDePasse").asText()).isEqualTo("Mot de passe");
        assertThat(def.at("/optionalVariables/0").asText()).isEqualTo("messageSucces");
        assertThat(def.at("/settings/uploadWaitMs").asInt()).isEqualTo(300000);
        assertThat(def.at("/settings/defaultDelayMs").asInt()).isEqualTo(900);   // gardé
        assertThat(def.at("/variables/identifiant").asText()).isEqualTo("ouail"); // gardé
        assertThat(def.has("messageSucces") || def.at("/variables/messageSucces").isTextual()).isTrue();
        flows.deleteById(f.getId());
    }

    @Test
    @SuppressWarnings("unchecked")
    void filesAreKeptForTheRunServedToTheWorkerThenDeletedAndAlreadySentOnesAreShown() throws Exception {
        long flowId = template().getId();
        MockMultipartFile a = new MockMultipartFile("files", "a.xlsx", "application/octet-stream", "AAA".getBytes());
        MockMultipartFile b = new MockMultipartFile("files", "données été.xlsx", "application/octet-stream", "BBB".getBytes());
        String body = mvc.perform(multipart("/api/flows/" + flowId + "/files").file(a).file(b)
                        .param("folders", "Perf global", "Délai REE & audit"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        JsonNode up = mapper.readTree(body);
        String batch = up.get("batchId").asText();
        JsonNode files = up.get("files");
        assertThat(files.get(1).get("name").asText()).isEqualTo("données été.xlsx");
        assertThat(files.get(1).get("folder").asText()).isEqualTo("Délai REE & audit");
        assertThat(files.get(0).get("previous")).isEmpty();

        String start = "{\"batchId\":\"" + batch + "\",\"fileIds\":[\"" + files.get(0).get("id").asText() + "\",\""
                + files.get(1).get("id").asText() + "\"],\"variables\":{}}";
        long runId = mapper.readTree(mvc.perform(post("/api/flows/" + flowId + "/runs/with-files")
                .contentType(MediaType.APPLICATION_JSON).content(start)).andReturn().getResponse().getContentAsString()).get("id").asLong();
        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.forClass(Map.class);
        verify(worker).startRun(payload.capture());
        List<Map<String, Object>> sent = (List<Map<String, Object>>) payload.getValue().get("files");
        assertThat(sent).hasSize(2);
        String url = (String) sent.get(0).get("url");
        assertThat(url).startsWith("http://backend:8080/api/internal/uploads/" + batch + "/");
        String path = url.substring("http://backend:8080".length());

        mvc.perform(get(path)).andExpect(status().isForbidden());
        assertThat(mvc.perform(get(path).header("X-Worker-Token", "secret")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).isEqualTo("AAA");

        // le worker rapporte le résultat de chaque fichier, puis la fin du run
        String sha = files.get(0).get("sha256").asText();
        String items = "{\"type\":\"data\",\"datasets\":{},\"variables\":{},\"items\":[{\"element\":\"a\",\"status\":\"ok\",\"sha256\":\"" + sha + "\"}]}";
        mvc.perform(post("/api/internal/runs/" + runId + "/events").header("X-Worker-Token", "secret")
                .contentType(MediaType.APPLICATION_JSON).content(items)).andExpect(status().isNoContent());
        mvc.perform(post("/api/internal/runs/" + runId + "/events").header("X-Worker-Token", "secret")
                .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"status\",\"status\":\"succeeded\"}"))
                .andExpect(status().isNoContent());
        assertThat(Files.exists(Path.of(props.dataDir(), "uploads", batch))).isFalse();

        // nouveau choix du même fichier : l'app sait qu'il a déjà été envoyé avec succès
        JsonNode again = mapper.readTree(mvc.perform(multipart("/api/flows/" + flowId + "/files").file(a).param("folders", "Perf global"))
                .andReturn().getResponse().getContentAsString());
        JsonNode prev = again.get("files").get(0).get("previous");
        assertThat(prev).hasSize(1);
        assertThat(prev.get(0).get("status").asText()).isEqualTo("ok");
        assertThat(prev.get(0).get("runId").asLong()).isEqualTo(runId);
    }
}
