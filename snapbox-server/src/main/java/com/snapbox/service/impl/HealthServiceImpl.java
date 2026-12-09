package com.snapbox.service.impl;

import com.snapbox.mapper.HealthMapper;
import com.snapbox.service.HealthService;
import org.springframework.stereotype.Service;

@Service
public class HealthServiceImpl implements HealthService {
    private final HealthMapper mapper;

    HealthServiceImpl(HealthMapper mapper) {
        this.mapper = mapper;
    }

    @Override
    public void checkReadiness() {
        // 探针只检查连接和表权限，不查询或返回任何用户数据。
        mapper.probeTables();
    }
}
