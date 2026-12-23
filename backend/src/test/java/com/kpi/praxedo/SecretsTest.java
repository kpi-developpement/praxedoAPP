package com.kpi.praxedo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.kpi.praxedo.flow.Flow;
import com.kpi.praxedo.flow.FlowRepository;
import com.kpi.praxedo.run.RunRepository;
import com.kpi.praxedo.secret.FlowSecrets;
import com.kpi.praxedo.secret.SecretMigration;
import com.kpi.praxedo.worker.WorkerClient;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:secrets;DB_CLOSE_DELAY=-1",
        "app.worker-token=secret",
        "app.data-dir=target/test-secrets",
        "app.seed-demo=false"
})
@AutoConfigureMockMvc
class SecretsTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired FlowRepository flows;
    @Autowired RunRepository runs;
    @Autowired SecretMigration migration;
    @MockitoBean WorkerClient worker;

    private static final String FLOW = """
            {"name":"Login","definition":{"startUrl":"https://eu5.praxedo.com/eTech/Search.do Praxedo Web - Sign In",
             "variables":{"user":"demo","motDePasse":"s3cret"},
             "steps":[{"id":"a","type":"type","selector":"#u","value":"{{user}}"},
                      {"id":"b","type":"type","selector":"#p","value":"{{motDePasse}}"},
                      {"id":"c","type":"click","selector":"#go"}]}}""";

    private JsonNode create() throws Exception {
        String body = mvc.perform(post("/api/flows").contentType(MediaType.APPLICATION_JSON).content(FLOW))
                .andExpect(status().is2xxSuccessful())
                .andReturn().getResponse().getContentAsString();
        return mapper.readTree(body);
    }

    @Test
    @SuppressWarnings("unchecked")
    void passwordIsEncryptedInDatabaseMaskedOnRunsAndClearOnlyForTheWorker() throws Exception {
        JsonNode created = create();
        long id = created.get("id").asLong();
        String stored = flows.findById(id).orElseThrow().getDefinition().at("/variables/motDePasse").asText();
        assertThat(stored).startsWith("enc:v1:").doesNotContain("s3cret");
        assertThat(created.toString()).doesNotContain("s3cret");
        assertThat(created.at("/definition/startUrl").asText()).isEqualTo("https://eu5.praxedo.com/eTech/Search.do");
        assertThat(created.at("/definition/variables/user").asText()).isEqualTo("demo");

        // Ré-enregistrer avec la valeur masquée garde le mot de passe
        ObjectNode again = (ObjectNode) created.deepCopy();
        ((ObjectNode) again.get("definition").get("variables")).put("motDePasse", FlowSecrets.MASK);
        mvc.perform(put("/api/flows/" + id).contentType(MediaType.APPLICATION_JSON).content(again.toString()))
                .andExpect(status().isOk());

        String runBody = mvc.perform(post("/api/flows/" + id + "/runs").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andReturn().getResponse().getContentAsString();
        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.forClass(Map.class);
        verify(worker).startRun(payload.capture());
        JsonNode sent = mapper.valueToTree(payload.getValue().get("flow"));
        assertThat(sent.at("/variables/motDePasse").asText()).isEqualTo("s3cret");
        assertThat(runBody).doesNotContain("s3cret").doesNotContain("enc:v1:");
        long runId = mapper.readTree(runBody).get("id").asLong();
        assertThat(runs.findById(runId).orElseThrow().getVariables().get("motDePasse").asText()).isEqualTo(FlowSecrets.MASK);

        // « Relancer » renvoie la valeur masquée : le worker reçoit quand même le vrai mot de passe
        clearInvocations(worker);
        mvc.perform(post("/api/flows/" + id + "/runs").contentType(MediaType.APPLICATION_JSON)
                .content("{\"motDePasse\":\"" + FlowSecrets.MASK + "\"}"));
        verify(worker).startRun(payload.capture());
        assertThat(mapper.valueToTree(payload.getValue().get("flow")).at("/variables/motDePasse").asText()).isEqualTo("s3cret");
    }

    @Test
    @SuppressWarnings("unchecked")
    void recorderReplaysTheStepsBeforeTheInsertPointWithTheRealPassword() throws Exception {
        long id = create().get("id").asLong();
        when(worker.startRecorder(any())).thenReturn(mapper.readTree("{\"id\":\"r1\",\"key\":\"k\"}"));
        mvc.perform(post("/api/recorder/sessions").contentType(MediaType.APPLICATION_JSON)
                .content("{\"flowId\":" + id + ",\"replayUntil\":2}")).andExpect(status().isOk());
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.forClass(Map.class);
        verify(worker).startRecorder(req.capture());
        JsonNode replay = mapper.valueToTree(req.getValue().get("replay"));
        assertThat(replay.get("steps")).hasSize(2);
        assertThat(replay.at("/variables/motDePasse").asText()).isEqualTo("s3cret");
        assertThat(req.getValue().get("sessionKey")).isNull();
    }

    @Test
    void oldFlowsAreFixedAtStartup() throws Exception {
        Flow old = new Flow();
        old.setName("ancien");
        old.setDefinition(mapper.readTree("""
                {"startUrl":"https://site/login Mon site - Connexion","variables":{"password":"clair"},"steps":[]}"""));
        old = flows.save(old);
        migration.run((ApplicationArguments) null);
        JsonNode def = flows.findById(old.getId()).orElseThrow().getDefinition();
        assertThat(def.get("startUrl").asText()).isEqualTo("https://site/login");
        assertThat(def.at("/variables/password").asText()).startsWith("enc:v1:");
    }
}
