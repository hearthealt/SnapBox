package com.snapbox.integration.wechat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(WechatAuthSettings.class)
class WechatAuthConfiguration {
    @Bean
    WechatCodeExchange wechatExchange(WechatAuthSettings settings, RestClient.Builder builder, ObjectMapper json) {
        if (empty(settings.appId()) && empty(settings.appSecret())) {
            // 未配置凭据时保留健康检查，不签发任何登录会话。
            return code -> { throw LiveWechatExchange.unavailable("missing_credentials", null); };
        }
        if (settings.appId() == null || !settings.appId().matches("wx[0-9a-fA-F]{16}")
                || settings.appSecret() == null || !settings.appSecret().matches("[A-Za-z0-9]{32}")) {
            throw new IllegalStateException("微信 AppID 或 AppSecret 配置格式不正确");
        }
        var transport = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(transport);
        factory.setReadTimeout(Duration.ofSeconds(5));
        return new LiveWechatExchange(settings, builder.requestFactory(factory), json);
    }

    @Bean
    @Profile("local")
    @ConditionalOnProperty(prefix = "snapbox.wechat-reminders", name = {"enabled", "check-token-on-startup"},
        havingValue = "true")
    ApplicationRunner wechatReminderTokenCheck(WechatReminderClient reminders) {
        return args -> reminders.checkAccessToken();
    }

    private static boolean empty(String value) { return value == null || value.isBlank(); }
}
