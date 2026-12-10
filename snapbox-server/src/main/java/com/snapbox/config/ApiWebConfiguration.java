package com.snapbox.config;

import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.snapbox.common.ApiResponse;
import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.service.BackupService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

@Configuration(proxyBeanMethods = false)
class ApiWebConfiguration {
    private static final Logger log = LoggerFactory.getLogger(ApiWebConfiguration.class);
    static final String AUTH_DURATION = ApiWebConfiguration.class.getName() + ".authMs";
    // 即使正文的 10,000 个补充平面字符都用 JSON 转义，也要能放入请求体。
    static final int MAX_BODY_BYTES = 160 * 1024;
    private static final int MAX_AVATAR_REQUEST_BYTES = (2 * 1024 + 16) * 1024;

    @Bean
    Jackson2ObjectMapperBuilderCustomizer jsonLimits() {
        return builder -> builder.postConfigurer(mapper -> {
            mapper.getFactory().setStreamReadConstraints(StreamReadConstraints.builder()
                .maxNestingDepth(24).maxStringLength(32_000).maxNumberLength(32).build());
            mapper.coercionConfigFor(LogicalType.Textual)
                .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail);
        });
    }

    @Bean
    OncePerRequestFilter apiResponses(ObjectMapper json, RuntimeConfigService runtime) {
        return new OncePerRequestFilter() {
            @Override
            protected boolean shouldNotFilter(HttpServletRequest request) {
                return !isApi(request) && !request.getRequestURI().equals(request.getContextPath() + "/healthz");
            }

            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                    throws ServletException, IOException {
                long start = System.nanoTime();
                // 不接受外部提供的请求编号。
                String requestId = "req_" + UUID.randomUUID();
                request.setAttribute(ApiResponse.REQUEST_ID, requestId);
                response.setHeader("X-Request-Id", requestId);
                boolean api = isApi(request);
                if (api) response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
                boolean completed = false;
                // 让同一请求中的微信换码日志可用 requestId 查找，结束后清理线程上的编号。
                try (var ignored = MDC.putCloseable(ApiResponse.REQUEST_ID, requestId)) {
                    if (api && request.getContentLengthLong() > bodyLimit(request)) {
                        response.setStatus(413);
                        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                        json.writeValue(response.getOutputStream(), new ApiResponse<>(41300, "请求内容过大", null, requestId));
                    } else {
                        chain.doFilter(request, response);
                    }
                    completed = true;
                } finally {
                    long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                    int status = completed || response.isCommitted() ? response.getStatus() : 500;
                    int slowMs = runtime.slowMs();
                    if (elapsed >= slowMs || status >= 500 || !completed) {
                        // 只记录 Spring 的路由模板；提前被拒或未匹配时，不回退到原始 URL。
                        Object route = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
                        log.info("接口耗时 requestId={} method={} route={} status={} durationMs={} authMs={}",
                            requestId, request.getMethod(), route == null ? "unmatched" : route,
                            status, elapsed, request.getAttribute(AUTH_DURATION));
                    }
                }
            }
        };
    }

    private static boolean isApi(HttpServletRequest request) {
        String path=request.getRequestURI().substring(request.getContextPath().length());
        return path.startsWith("/api/v1/") || path.startsWith("/admin-api/");
    }

    private static long bodyLimit(HttpServletRequest request) {
        // 大文件仅用于媒体和备份，JSON 保留原上限。
        String type = request.getContentType();
        if (!"POST".equals(request.getMethod()) || type == null
                || !type.split(";", 2)[0].strip().equalsIgnoreCase(MediaType.MULTIPART_FORM_DATA_VALUE)) {
            return MAX_BODY_BYTES;
        }
        return switch (request.getRequestURI().substring(request.getContextPath().length())) {
            case "/api/v1/user/profile" -> MAX_AVATAR_REQUEST_BYTES;
            case "/api/v1/attachments/upload" -> (10 * 1024L + 32) * 1024;
            case "/api/v1/backup/restore" -> BackupService.MAX_BYTES + 1024 * 1024;
            default -> MAX_BODY_BYTES;
        };
    }
}
