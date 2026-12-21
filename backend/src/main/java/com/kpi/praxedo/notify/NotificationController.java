package com.kpi.praxedo.notify;

import java.util.List;
import java.util.Map;

import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    private final NotificationRepository repository;

    public NotificationController(NotificationRepository repository) {
        this.repository = repository;
    }

    @GetMapping
    public Map<String, Object> list() {
        List<Notification> items = repository.findTop50ByOrderByIdDesc();
        return Map.of("unread", repository.countByReadFlagFalse(), "items", items);
    }

    @PostMapping("/read-all")
    @Transactional
    public void readAll() {
        List<Notification> all = repository.findAll();
        all.forEach(n -> n.setRead(true));
        repository.saveAll(all);
    }
}
