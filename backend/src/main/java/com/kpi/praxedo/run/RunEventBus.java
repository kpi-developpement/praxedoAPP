package com.kpi.praxedo.run;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Diffuse les logs et changements de statut d'un run à l'UI en direct (Server-Sent Events). */
@Component
public class RunEventBus {

    private static final long TIMEOUT_MS = 60L * 60 * 1000;

    private final Map<Long, List<SseEmitter>> emitters = new ConcurrentHashMap<>();

    public SseEmitter subscribe(Long runId) {
        SseEmitter emitter = new SseEmitter(TIMEOUT_MS);
        List<SseEmitter> list = emitters.computeIfAbsent(runId, k -> new CopyOnWriteArrayList<>());
        list.add(emitter);
        Runnable remove = () -> list.remove(emitter);
        emitter.onCompletion(remove);
        emitter.onTimeout(remove);
        emitter.onError(e -> remove.run());
        return emitter;
    }

    public void send(SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data));
        } catch (IOException | IllegalStateException e) {
            emitter.completeWithError(e);
        }
    }

    public void publish(Long runId, String name, Object data) {
        List<SseEmitter> list = emitters.get(runId);
        if (list == null) {
            return;
        }
        for (SseEmitter emitter : list) {
            send(emitter, name, data);
        }
    }

    public void complete(Long runId) {
        List<SseEmitter> list = emitters.remove(runId);
        if (list != null) {
            list.forEach(SseEmitter::complete);
        }
    }
}
