package com.kpi.praxedo.run;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

public interface RunRepository extends JpaRepository<Run, Long> {
    List<Run> findTop100ByOrderByIdDesc();
    List<Run> findTop100ByFlowIdOrderByIdDesc(Long flowId);
    List<Run> findByStatusIn(List<RunStatus> statuses);
}
