package com.snapbox.config;

import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.snapbox.common.ApiResponse;
import com.snapbox.service.BackupService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration(proxyBeanMethods = false)
class ApiWebConfiguration {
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
    OncePerRequestFilter privateResponses(ObjectMapper json) {
        return new OncePerRequestFilter() {
            @Override
            protected boolean shouldNotFilter(HttpServletRequest request) {
                return !request.getRequestURI().startsWith(request.getContextPath() + "/api/v1/");
            }

            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                    throws ServletException, IOException {
                // 不接受外部提供的请求编号；私人记录响应禁止缓存。
                String requestId = "req_" + UUID.randomUUID();
                request.setAttribute(ApiResponse.REQUEST_ID, requestId);
                response.setHeader("X-Request-Id", requestId);
                response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
                // 让同一请求中的微信换码日志可用 requestId 查找，结束后清理线程上的编号。
                try (var ignored = MDC.putCloseable(ApiResponse.REQUEST_ID, requestId)) {
                    // 大文件仅用于媒体和备份，JSON 保留原上限。
                    String type = request.getContentType();
                    boolean avatarUpload = "POST".equals(request.getMethod())
                        && request.getRequestURI().equals(request.getContextPath() + "/api/v1/user/profile")
                        && type != null && type.split(";", 2)[0].strip().equalsIgnoreCase(MediaType.MULTIPART_FORM_DATA_VALUE);
                    boolean attachmentUpload = "POST".equals(request.getMethod())
                        && request.getRequestURI().equals(request.getContextPath()+"/api/v1/attachments/upload")
                        && type != null && type.split(";",2)[0].strip().equalsIgnoreCase(MediaType.MULTIPART_FORM_DATA_VALUE);
                    boolean backupUpload = "POST".equals(request.getMethod())
                        && request.getRequestURI().equals(request.getContextPath()+"/api/v1/backup/restore")
                        && type != null && type.split(";",2)[0].strip().equalsIgnoreCase(MediaType.MULTIPART_FORM_DATA_VALUE);
                    long limit = backupUpload ? BackupService.MAX_BYTES+1024*1024 : avatarUpload ? MAX_AVATAR_REQUEST_BYTES : attachmentUpload ? (10*1024L+32)*1024 : MAX_BODY_BYTES;
                    if (request.getContentLengthLong() > limit) {
                        response.setStatus(413);
                        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                        json.writeValue(response.getOutputStream(), new ApiResponse<>(41300, "请求内容过大", null, requestId));
                        return;
                    }
                    chain.doFilter(request, response);
                }
            }
        };
    }
}
