package com.kpi.praxedo.notify;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

public interface NotificationRepository extends JpaRepository<Notification, Long> {
    List<Notification> findTop50ByOrderByIdDesc();
    long countByReadFlagFalse();
}
