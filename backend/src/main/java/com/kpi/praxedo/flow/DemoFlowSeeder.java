package com.kpi.praxedo.flow;

import java.io.InputStream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.kpi.praxedo.config.AppProperties;

/** Crée le flow de démo au premier démarrage (si la base ne contient aucun flow). */
@Component
@org.springframework.core.annotation.Order(10)
public class DemoFlowSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DemoFlowSeeder.class);

    private final FlowRepository repository;
    private final FlowService service;
    private final AppProperties props;
    private final ObjectMapper mapper;

    public DemoFlowSeeder(FlowRepository repository, FlowService service, AppProperties props, ObjectMapper mapper) {
        this.repository = repository;
        this.service = service;
        this.props = props;
        this.mapper = mapper;
    }

    @Override
    public void run(ApplicationArguments args) throws Exception {
        if (!props.seedDemo() || repository.count() > 0) {
            return;
        }
        try (InputStream in = new ClassPathResource("demo-flow.json").getInputStream()) {
            FlowRequest req = mapper.readValue(in, FlowRequest.class);
            service.create(req);
            log.info("Flow de démo créé");
        }
    }
}
