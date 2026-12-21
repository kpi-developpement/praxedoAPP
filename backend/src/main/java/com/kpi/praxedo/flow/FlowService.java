package com.kpi.praxedo.flow;

import java.util.List;
import java.util.NoSuchElementException;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FlowService {

    private final FlowRepository repository;
    private final FlowValidator validator;

    public FlowService(FlowRepository repository, FlowValidator validator) {
        this.repository = repository;
        this.validator = validator;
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
        flow.setDefinition(validator.validateAndNormalize(req.definition()));
    }
}
