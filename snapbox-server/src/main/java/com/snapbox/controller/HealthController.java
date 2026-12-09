package com.snapbox.controller;

import com.snapbox.service.HealthService;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
    private final HealthService health;

    HealthController(HealthService health) {
        this.health = health;
    }

    @GetMapping("/healthz")
    ResponseEntity<Map<String, String>> readiness() {
        health.checkReadiness();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("status", "UP"));
    }
}
