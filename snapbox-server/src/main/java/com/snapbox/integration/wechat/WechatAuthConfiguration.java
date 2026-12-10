package com.snapbox.integration.wechat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.config.runtime.RuntimeConfigService;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

@Configuration(proxyBeanMethods = false)
class WechatAuthConfiguration {
    @Bean
    WechatCodeExchange wechatExchange(RuntimeConfigService runtime, RestClient.Builder builder, ObjectMapper json) {
        var transport = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(transport);
        factory.setReadTimeout(Duration.ofSeconds(5));
        return new LiveWechatExchange(() -> runtime.current().credential(), builder.clone().requestFactory(factory), json);
    }

    @Bean
    @Profile("local")
    @ConditionalOnProperty(prefix = "snapbox.wechat-reminders", name = {"enabled", "check-token-on-startup"},
        havingValue = "true")
    ApplicationRunner wechatReminderTokenCheck(WechatReminderClient reminders) {
        return args -> reminders.checkAccessToken();
    }
}
