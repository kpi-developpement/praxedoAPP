package com.kpi.praxedo;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:cors;DB_CLOSE_DELAY=-1",
        "app.seed-demo=false",
        "app.cors-origins=http://*:2635, http://localhost:3000"
})
@AutoConfigureMockMvc
class CorsTest {

    @Autowired MockMvc mvc;

    @Test
    void uiOnServerPortIsAllowedFromAnyHost() throws Exception {
        mvc.perform(options("/api/flows")
                        .header("Origin", "http://10.10.10.25:2635")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://10.10.10.25:2635"));
    }

    @Test
    void otherPortIsRejected() throws Exception {
        mvc.perform(options("/api/flows")
                        .header("Origin", "http://10.10.10.25:9999")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden());
    }
}
