package com.kpi.praxedo.run;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

public interface RunLogRepository extends JpaRepository<RunLog, Long> {
    List<RunLog> findByRunIdOrderByIdAsc(Long runId);
}
