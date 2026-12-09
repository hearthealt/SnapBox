package com.snapbox.config;

import com.snapbox.security.AuthScope;
import com.snapbox.security.BearerTokens;
import com.snapbox.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
class PrivateApiConfiguration implements WebMvcConfigurer {
    private final AuthService auth;

    PrivateApiConfiguration(AuthService auth) {
        this.auth = auth;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // 登录入口除外；所有版本内的私有接口默认校验会话和账号状态。
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                long start = System.nanoTime();
                try {
                    String token = BearerTokens.require(request);
                    request.setAttribute(AuthScope.ATTRIBUTE, auth.authenticate(token));
                    // 退出接口使用同一个已验证的令牌，只撤销当前会话。
                    request.setAttribute(BearerTokens.ATTRIBUTE, token);
                    return true;
                } finally {
                    request.setAttribute(ApiWebConfiguration.AUTH_DURATION,
                        TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start));
                }
            }
        }).addPathPatterns("/api/v1/**").excludePathPatterns("/api/v1/auth/wechat");
    }
}
