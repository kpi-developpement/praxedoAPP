package com.kpi.praxedo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.client.ResourceAccessException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kpi.praxedo.notify.NotificationRepository;
import com.kpi.praxedo.run.RunLogRepository;
import com.kpi.praxedo.worker.WorkerClient;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:test;DB_CLOSE_DELAY=-1",
        "app.worker-token=secret",
        "app.callback-base=http://backend:8080",
        "app.data-dir=target/test-data",
        "app.seed-demo=true"
})
@AutoConfigureMockMvc
class ApiIntegrationTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired RunLogRepository logs;
    @Autowired NotificationRepository notifications;
    @MockitoBean WorkerClient worker;

    private long createFlow(String definition) throws Exception {
        String body = "{\"name\":\"Test\",\"definition\":" + definition + "}";
        String res = mvc.perform(post("/api/flows").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return mapper.readTree(res).get("id").asLong();
    }

    @Test
    void demoFlowIsSeeded() throws Exception {
        mvc.perform(get("/api/flows"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[?(@.name =~ /Démo.*/)]").exists());
    }

    @Test
    void createFlowAssignsMissingStepIds() throws Exception {
        long id = createFlow("{\"steps\":[{\"type\":\"click\",\"selector\":\"#a\"},"
                + "{\"type\":\"loop\",\"mode\":\"count\",\"times\":2,\"steps\":[{\"type\":\"wait\",\"ms\":10}]}]}");
        String res = mvc.perform(get("/api/flows/" + id)).andReturn().getResponse().getContentAsString();
        JsonNode steps = mapper.readTree(res).at("/definition/steps");
        assertThat(steps.get(0).get("id").asText()).isNotBlank();
        assertThat(steps.get(1).at("/steps/0/id").asText()).isNotBlank();
    }

    @Test
    void rejectsInvalidSteps() throws Exception {
        mvc.perform(post("/api/flows").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"X\",\"definition\":{\"steps\":[{\"type\":\"teleport\"},{\"type\":\"click\"}]}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("type inconnu")))
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("selector obligatoire")));
    }

    @Test
    @SuppressWarnings("unchecked")
    void fullRunLifecycleWithWorkerEvents() throws Exception {
        long flowId = createFlow("{\"variables\":{\"a\":\"1\",\"b\":\"2\"},"
                + "\"settings\":{\"notifyOnFinish\":true},"
                + "\"steps\":[{\"id\":\"s1\",\"type\":\"navigate\",\"url\":\"http://x\"}]}");

        String res = mvc.perform(post("/api/flows/" + flowId + "/runs").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"variables\":{\"b\":\"override\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("QUEUED"))
                .andReturn().getResponse().getContentAsString();
        long runId = mapper.readTree(res).get("id").asLong();

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.forClass(Map.class);
        verify(worker).startRun(payload.capture());
        assertThat(payload.getValue().get("callbackUrl"))
                .isEqualTo("http://backend:8080/api/internal/runs/" + runId + "/events");
        JsonNode sentFlow = (JsonNode) payload.getValue().get("flow");
        assertThat(sentFlow.at("/variables/a").asText()).isEqualTo("1");
        assertThat(sentFlow.at("/variables/b").asText()).isEqualTo("override");
        assertThat((String) payload.getValue().get("liveKey")).hasSize(32);

        String url = "/api/internal/runs/" + runId + "/events";
        mvc.perform(post(url).header("X-Worker-Token", "wrong").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"status\",\"status\":\"running\"}"))
                .andExpect(status().isForbidden());

        event(url, "{\"type\":\"status\",\"status\":\"running\"}");
        event(url, "{\"type\":\"progress\",\"stepId\":\"s1\",\"state\":\"running\"}");
        mvc.perform(get("/api/runs/" + runId)).andExpect(jsonPath("$.currentStepId").value("s1"));
        event(url, "{\"type\":\"progress\",\"state\":\"paused\"}");
        mvc.perform(get("/api/runs/" + runId)).andExpect(jsonPath("$.paused").value(true));
        mvc.perform(post("/api/runs/" + runId + "/pause")).andExpect(status().isOk());
        verify(worker).pauseRun(runId);
        event(url, "{\"type\":\"log\",\"level\":\"info\",\"stepId\":\"s1\",\"stepType\":\"navigate\","
                + "\"message\":\"ok\",\"stepsDone\":1,\"screenshot\":\"aGVsbG8=\"}");
        event(url, "{\"type\":\"notify\",\"level\":\"warn\",\"title\":\"Erreur serveur\",\"message\":\"refresh\"}");
        event(url, "{\"type\":\"data\",\"datasets\":{\"rows\":[{\"n\":\"1\",\"c\":\"a;b\"},{\"n\":\"2\",\"c\":\"x\"}]},"
                + "\"variables\":{\"a\":\"1\"}}");
        event(url, "{\"type\":\"status\",\"status\":\"succeeded\",\"stepsDone\":1}");

        mvc.perform(get("/api/runs/" + runId))
                .andExpect(jsonPath("$.status").value("SUCCEEDED"))
                .andExpect(jsonPath("$.stepsDone").value(1))
                .andExpect(jsonPath("$.output.datasets.rows.length()").value(2));

        assertThat(logs.findByRunIdOrderByIdAsc(runId)).hasSize(1);
        String shot = logs.findByRunIdOrderByIdAsc(runId).get(0).getScreenshot();
        assertThat(shot).endsWith(".jpg");
        mvc.perform(get("/api/runs/" + runId + "/screenshots/" + shot)).andExpect(status().isOk());

        mvc.perform(get("/api/runs/" + runId + "/datasets/rows.csv"))
                .andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("n;c")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("1;\"a;b\"")));

        // notify event + notification de fin (notifyOnFinish)
        assertThat(notifications.findAll()).extracting("runId").filteredOn(r -> r.equals(runId)).hasSize(2);
    }

    @Test
    void workerDownMarksRunFailed() throws Exception {
        long flowId = createFlow("{\"steps\":[]}");
        doThrow(new ResourceAccessException("connection refused")).when(worker).startRun(any());
        mvc.perform(post("/api/flows/" + flowId + "/runs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("FAILED"))
                .andExpect(jsonPath("$.error").value(org.hamcrest.Matchers.containsString("Worker injoignable")));
    }

    @Test
    void selectorFromHtmlIsPassedToWorker() throws Exception {
        org.mockito.Mockito.when(worker.selectorFromHtml(any()))
                .thenReturn(mapper.readTree("{\"ok\":true,\"selector\":\"input[name=\\\"identifier\\\"]\"}"));
        mvc.perform(post("/api/selector/from-html").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"html\":\"<input name=\\\"identifier\\\">\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.selector").value("input[name=\"identifier\"]"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void recorderSessionUsesTheFlowSession() throws Exception {
        org.mockito.Mockito.when(worker.startRecorder(any()))
                .thenReturn(mapper.readTree("{\"id\":\"abc\",\"key\":\"k\"}"));
        mvc.perform(post("/api/recorder/sessions").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"https://exemple.com\",\"flowId\":4}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("abc"));
        ArgumentCaptor<Map<String, Object>> req = ArgumentCaptor.forClass(Map.class);
        verify(worker).startRecorder(req.capture());
        assertThat(req.getValue().get("sessionKey")).isEqualTo("flow-4");
        mvc.perform(post("/api/recorder/sessions").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void screenshotPathTraversalIsRejected() throws Exception {
        mvc.perform(get("/api/runs/1/screenshots/..%2F..%2Fetc%2Fpasswd")).andExpect(status().is4xxClientError());
    }

    private void event(String url, String json) throws Exception {
        mvc.perform(post(url).header("X-Worker-Token", "secret").contentType(MediaType.APPLICATION_JSON).content(json))
                .andExpect(status().isNoContent());
    }
}
