package com.snapbox.integration.wechat;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.common.ApiResponse;
import com.snapbox.config.runtime.WechatCredentials;
import com.snapbox.exception.ApiProblem;
import java.net.URI;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.UnknownContentTypeException;
import org.springframework.web.util.UriComponentsBuilder;

final class LiveWechatExchange implements WechatCodeExchange {
    private static final Logger log = LoggerFactory.getLogger(LiveWechatExchange.class);
    private static final String CODE_ENDPOINT = "https://api.weixin.qq.com/sns/jscode2session";
    private final java.util.function.Supplier<WechatCredentials> current;
    private final RestClient client;

    LiveWechatExchange(WechatAuthSettings settings, RestClient.Builder builder, ObjectMapper json) {
        this(() -> WechatCredentials.of(settings.appId(), settings.appSecret(), 0), builder, json);
    }

    LiveWechatExchange(java.util.function.Supplier<WechatCredentials> current, RestClient.Builder builder, ObjectMapper json) {
        this.current = current;
        // 微信有时用 text/plain 标记 JSON；仅在此客户端接受，不改共享或服务端转换器。
        var plainJson = new MappingJackson2HttpMessageConverter(json);
        plainJson.setSupportedMediaTypes(List.of(MediaType.TEXT_PLAIN));
        this.client = builder.clone().messageConverters(converters -> converters.add(plainJson)).build();
    }

    @Override
    public Identity exchange(String code) { return exchange(code,current.get()); }

    @Override
    public Identity exchange(String code, WechatCredentials credentials) {
        if (credentials == null) throw unavailable("missing_credentials", null);
        long start = System.nanoTime();
        try {
            return exchangeCode(code, credentials);
        } finally {
            long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
            // 仅记录计时和请求编号，换码地址的查询参数包含微信凭证。
            if (elapsed >= 300) log.info("微信换码耗时 requestId={} durationMs={}", MDC.get(ApiResponse.REQUEST_ID), elapsed);
            else log.debug("微信换码耗时 requestId={} durationMs={}", MDC.get(ApiResponse.REQUEST_ID), elapsed);
        }
    }

    private Identity exchangeCode(String code, WechatCredentials credentials) {
        URI uri = UriComponentsBuilder.fromUriString(CODE_ENDPOINT)
            .queryParam("appid", "{appId}").queryParam("secret", "{secret}")
            .queryParam("js_code", "{code}").queryParam("grant_type", "authorization_code")
            .encode().buildAndExpand(credentials.appId(), credentials.secret(), code).toUri();
        WechatReply reply;
        try {
            // 微信 code 只能使用一次；失败时让客户端重新获取，服务端不自动重试。
            reply = client.get().uri(uri).retrieve().body(WechatReply.class);
        } catch (ResourceAccessException e) {
            throw unavailable("transport", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
        } catch (RestClientResponseException e) {
            throw unavailable("http_status", e.getStatusCode().value());
        } catch (UnknownContentTypeException e) {
            // 只识别固定类型，不记录上游提供的响应头原文。
            String contentType = MediaType.TEXT_PLAIN.includes(e.getContentType()) ? "text/plain"
                : MediaType.TEXT_HTML.includes(e.getContentType()) ? "text/html" : "other";
            throw unavailable("response_content_type", contentType);
        } catch (RestClientException e) {
            throw unavailable("response_read", e.getClass().getSimpleName());
        }
        if (reply == null) throw unavailable("empty_response", null);
        int err = reply.errorCode() == null ? 0 : reply.errorCode();
        if (err == 40029 || err == 40163) throw ApiProblem.badRequest("登录凭证无效或已过期");
        if (err == 45011) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS, 42900, "登录过于频繁，请稍后重试");
        if (err != 0) throw unavailable("upstream_errcode", err);
        if (reply.openid() == null || !reply.openid().matches("[A-Za-z0-9_-]{1,128}")) {
            throw unavailable("invalid_identity", null);
        }
        return new Identity(credentials.appId(), reply.openid());
    }

    static ApiProblem unavailable(String reason, Object detail) {
        // 异常正文、请求 URL、微信 errmsg 和响应体都可能含敏感信息，仅记录固定分类和安全字段。
        log.warn("微信换码失败 requestId={} reason={} detail={}", MDC.get(ApiResponse.REQUEST_ID), reason, detail);
        return ApiProblem.unavailable();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record WechatReply(String openid, @JsonProperty("errcode") Integer errorCode) {}
}
