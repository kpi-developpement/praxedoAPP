package com.kpi.praxedo.flow;

import java.util.List;
import java.util.NoSuchElementException;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FlowService {

    private final FlowRepository repository;
    private final FlowValidator validator;
    private final com.kpi.praxedo.secret.FlowSecrets secrets;

    public FlowService(FlowRepository repository, FlowValidator validator, com.kpi.praxedo.secret.FlowSecrets secrets) {
        this.repository = repository;
        this.validator = validator;
        this.secrets = secrets;
    }

    public List<Flow> list() {
        return repository.findAll();
    }

    public Flow get(Long id) {
        return repository.findById(id).orElseThrow(() -> new NoSuchElementException("Flow " + id + " introuvable"));
    }

    @Transactional
    public Flow create(FlowRequest req) {
        Flow flow = new Flow();
        apply(flow, req);
        return repository.save(flow);
    }

    @Transactional
    public Flow update(Long id, FlowRequest req) {
        Flow flow = get(id);
        apply(flow, req);
        return repository.save(flow);
    }

    @Transactional
    public Flow duplicate(Long id) {
        Flow src = get(id);
        Flow copy = new Flow();
        copy.setName(src.getName() + " (copie)");
        copy.setDescription(src.getDescription());
        copy.setDefinition(src.getDefinition().deepCopy());
        return repository.save(copy);
    }

    @Transactional
    public void delete(Long id) {
        repository.delete(get(id));
    }

    private void apply(Flow flow, FlowRequest req) {
        flow.setName(req.name().trim());
        flow.setDescription(req.description());
        com.fasterxml.jackson.databind.node.ObjectNode def =
                (com.fasterxml.jackson.databind.node.ObjectNode) validator.validateAndNormalize(req.definition());
        // Les mots de passe ne vont jamais en clair dans la base.
        secrets.protect(def, flow.getDefinition());
        flow.setDefinition(def);
    }
}
