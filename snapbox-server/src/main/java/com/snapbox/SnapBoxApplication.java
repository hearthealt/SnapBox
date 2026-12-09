package com.snapbox;

import java.time.Clock;
import org.apache.ibatis.annotations.Mapper;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@org.springframework.scheduling.annotation.EnableScheduling
@SpringBootApplication
@MapperScan(basePackages = "com.snapbox.mapper", annotationClass = Mapper.class)
public class SnapBoxApplication {
    public static void main(String[] args) {
        SpringApplication.run(SnapBoxApplication.class, args);
    }

    // 用统一时钟生成 UTC 时间，测试可替换为固定时刻。
    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }
}
