package com.snapbox.service;

public interface HealthService {
    /** 核心表不可访问时抛出异常，探针不会误报服务就绪。 */
    void checkReadiness();
}
