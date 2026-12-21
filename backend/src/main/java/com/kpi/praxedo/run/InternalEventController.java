package com.kpi.praxedo.run;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.kpi.praxedo.config.AppProperties;

/** Point d'entrée des événements du worker (protégé par le secret partagé X-Worker-Token). */
@RestController
public class InternalEventController {

    private final RunService service;
    private final AppProperties props;

    public InternalEventController(RunService service, AppProperties props) {
        this.service = service;
        this.props = props;
    }

    @PostMapping("/api/internal/runs/{id}/events")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void event(@PathVariable Long id,
                      @RequestHeader(name = "X-Worker-Token", required = false) String token,
                      @RequestBody WorkerEvent event) {
        String expected = props.workerToken();
        if (expected != null && !expected.isBlank()) {
            byte[] a = expected.getBytes(StandardCharsets.UTF_8);
            byte[] b = (token == null ? "" : token).getBytes(StandardCharsets.UTF_8);
            if (!MessageDigest.isEqual(a, b)) {
                throw new SecurityException("Token worker invalide");
            }
        }
        service.handleEvent(id, event);
    }
}
