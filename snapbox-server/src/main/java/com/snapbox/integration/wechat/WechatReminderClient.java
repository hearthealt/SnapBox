package com.snapbox.integration.wechat;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.snapbox.entity.ReminderDelivery.Status;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Component
public final class WechatReminderClient {
    private static final Logger log = LoggerFactory.getLogger(WechatReminderClient.class);
    private static final URI TOKEN_URL = URI.create("https://api.weixin.qq.com/cgi-bin/stable_token");
    private static final String SEND_URL = "https://api.weixin.qq.com/cgi-bin/message/subscribe/send";
    private static final DateTimeFormatter MESSAGE_TIME = DateTimeFormatter.ofPattern("uuuu年M月d日 HH:mm", Locale.CHINA);
    private final WechatAuthSettings auth;
    private final RestClient client;
    private final ObjectReader responseReader;
    private final Clock clock;
    private String cachedToken;
    private Instant refreshAt = Instant.EPOCH;

    @Autowired
    WechatReminderClient(WechatAuthSettings auth, RestClient.Builder builder, ObjectMapper json, Clock clock) {
        this(auth, builder.clone().requestFactory(transport()).build(), json, clock);
    }

    WechatReminderClient(WechatAuthSettings auth, RestClient client, ObjectMapper json, Clock clock) {
        this.auth=auth; this.client=client; this.clock=clock;
        this.responseReader=json.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    public record Result(Status status, Integer errorCode) {}

    @FunctionalInterface
    public interface PreparedDispatch {
        Result send(String openId, String templateId, String targetState, long recordId, LocalDateTime utcRemindAt, ZoneId zone);
    }

    /** 取凭据在认领之前，不占用事务，也缩短用户取消与真正发起发送之间的空档。 */
    public PreparedDispatch prepare() {
        final String token;
        try {
            token=accessToken();
        } catch (UpstreamFailure e) {
            log.warn("微信提醒获取访问凭据失败 reason={} detail={} wxCode={}", e.reason, e.detail, e.errorCode);
            return (openId, templateId, state, id, at, zone) -> new Result(Status.FAILED, e.errorCode);
        }
        return (openId, templateId, state, id, at, zone) -> send(token, openId, templateId, state, id, at, zone);
    }

    private synchronized String accessToken() {
        Instant now = clock.instant();
        if (cachedToken != null && now.isBefore(refreshAt)) return cachedToken;
        var reply = post(TOKEN_URL, Map.of("grant_type", "client_credential", "appid", auth.appId(),
            "secret", auth.appSecret(), "force_refresh", false));
        if (reply.has("errcode")) {
            int code = errorCode(reply);
            if (code != 0) throw new UpstreamFailure("upstream_errcode", null, code);
        }
        var tokenField = reply.path("access_token");
        if (!tokenField.isTextual() || !tokenField.textValue().matches("[A-Za-z0-9._-]{1,8192}")) {
            throw new UpstreamFailure("invalid_payload", "access_token");
        }
        var expiry = reply.path("expires_in");
        if (!expiry.isIntegralNumber() || !expiry.canConvertToInt() || expiry.intValue() < 1) {
            throw new UpstreamFailure("invalid_payload", "expires_in");
        }
        int expiresIn = expiry.intValue();
        cachedToken = tokenField.textValue();
        refreshAt = now.plusSeconds(Math.min(7200, expiresIn) - Math.min(120, expiresIn / 2));
        return cachedToken;
    }

    private Result send(String token, String openId, String templateId, String state,
                        long id, LocalDateTime at, ZoneId zone) {
        var data = Map.of(
            // 微信通知可能出现在锁屏和服务通知中；不放标题、正文、备注或图片。
            "thing26", Map.of("value", "收纳事项提醒"),
            "time23", Map.of("value", MESSAGE_TIME.format(at.toInstant(ZoneOffset.UTC).atZone(zone))));
        try {
            var reply = post(URI.create(SEND_URL + "?access_token=" + token),
                Map.of("touser", openId, "template_id", templateId, "miniprogram_state", state,
                    "page", "pages/records/detail?id=" + id, "lang", "zh_CN", "data", data));
            int code = errorCode(reply);
            if (code == -1) return new Result(Status.UNKNOWN, code);
            if (code == 40001 || code == 40014 || code == 42001) discardToken(token);
            return new Result(code == 0 ? Status.SENT : Status.FAILED, code);
        } catch (UpstreamFailure e) {
            // 网络或解析异常不代表请求没被受理；本次不会再发。
            log.warn("微信提醒发送结果未确认 recordId={} reason={} detail={}", id, e.reason, e.detail);
            return new Result(Status.UNKNOWN, null);
        }
    }

    private synchronized void discardToken(String token) {
        if (token.equals(cachedToken)) cachedToken = null;
    }

    private JsonNode post(URI uri, Object body) {
        try {
            // 微信 JSON 也可能标记为 text/plain；先读文本，再按 JSON 解析。
            String raw = client.post().uri(uri).contentType(MediaType.APPLICATION_JSON).body(body).retrieve()
                .onStatus(status -> !status.is2xxSuccessful(), (request, response) -> {
                    throw new UpstreamFailure("http_status", response.getStatusCode().value());
                }).body(String.class);
            if (raw == null || raw.isBlank()) throw new UpstreamFailure("empty_response", null);
            var response = responseReader.readTree(raw);
            if (response == null || !response.isObject()) throw new UpstreamFailure("invalid_payload", "json_object");
            return response;
        } catch (ResourceAccessException e) {
            // 不记录异常信息或原因链：可能包含请求 URL、响应体或敏感凭据。
            throw new UpstreamFailure("transport", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
        } catch (RestClientException e) {
            throw new UpstreamFailure("response_read", e.getClass().getSimpleName());
        } catch (JsonProcessingException e) {
            throw new UpstreamFailure("invalid_json", null);
        }
    }

    private static int errorCode(JsonNode reply) {
        var code = reply.path("errcode");
        if (!code.isIntegralNumber() || !code.canConvertToInt()) throw new UpstreamFailure("invalid_payload", "errcode");
        return code.intValue();
    }

    private static JdkClientHttpRequestFactory transport() {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build());
        factory.setReadTimeout(Duration.ofSeconds(5));
        return factory;
    }

    private static final class UpstreamFailure extends RuntimeException {
        private final String reason;
        private final Object detail;
        private final Integer errorCode;

        UpstreamFailure(String reason, Object detail) { this(reason, detail, null); }

        UpstreamFailure(String reason, Object detail, Integer errorCode) {
            this.reason=reason;
            this.detail=detail;
            this.errorCode=errorCode;
        }
    }
}
