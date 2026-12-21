package com.kpi.praxedo.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final AppProperties props;

    public WebConfig(AppProperties props) {
        this.props = props;
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        String origins = props.corsOrigins() == null || props.corsOrigins().isBlank()
                ? "http://localhost:3000" : props.corsOrigins();
        registry.addMapping("/api/**")
                // Patterns acceptés : http://10.10.10.25:2635, http://*:2635 (n'importe quel hôte sur ce port)...
                .allowedOriginPatterns(java.util.Arrays.stream(origins.split(",")).map(String::trim)
                        .filter(o -> !o.isEmpty()).toArray(String[]::new))
                .allowedMethods("GET", "POST", "PUT", "DELETE", "OPTIONS");
    }
}
