package com.snapbox.integration.wechat;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.config.runtime.WechatCredentials;
import com.snapbox.entity.ReminderDelivery.Status;
import java.net.ProxySelector;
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
import org.springframework.http.HttpHeaders;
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
    private final java.util.function.Supplier<WechatCredentials> current;
    private final RestClient client;
    private final ObjectWriter requestWriter;
    private final ObjectReader responseReader;
    private final Clock clock;
    private String cachedToken;
    private String cachedAppId;
    private long cachedVersion=-1;
    private Instant refreshAt = Instant.EPOCH;

    @Autowired
    WechatReminderClient(RuntimeConfigService runtime, RestClient.Builder builder, ObjectMapper json, Clock clock) {
        this(() -> runtime.current().credential(), builder.clone().requestFactory(transport()).build(), json, clock);
    }

    WechatReminderClient(WechatAuthSettings auth, RestClient client, ObjectMapper json, Clock clock) {
        this(() -> WechatCredentials.of(auth.appId(),auth.appSecret(),0),client,json,clock);
    }

    private WechatReminderClient(java.util.function.Supplier<WechatCredentials> current, RestClient client, ObjectMapper json, Clock clock) {
        this.current=current; this.client=client; this.clock=clock;
        this.requestWriter=json.writer();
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
            logTokenFailure(e, "schedule");
            return (openId, templateId, state, id, at, zone) -> new Result(Status.FAILED, e.errorCode);
        }
        return (openId, templateId, state, id, at, zone) -> send(token, openId, templateId, state, id, at, zone);
    }

    /** 本机启动时可单独验证取凭据；不调用发送接口，不写投递状态。 */
    void checkAccessToken() {
        try {
            accessToken();
            log.info("微信提醒取凭据自检通过（未发送通知） jvmProxyHint={}", jvmProxyHint());
        } catch (UpstreamFailure e) {
            logTokenFailure(e, "startup");
        }
    }

    private static void logTokenFailure(UpstreamFailure failure, String trigger) {
        var hints = failure.httpHints;
        log.warn("微信提醒获取访问凭据失败 reason={} detail={} wxCode={} trigger={} responseType={} via={} jvmProxyHint={}",
            failure.reason, failure.detail, failure.errorCode, trigger,
            hints == null ? null : hints.responseType(), hints == null ? null : hints.via(), jvmProxyHint());
    }

    // 只记录 JVM 默认代理选择，不记代理地址；direct 不能排除透明代理或网关。
    private static String jvmProxyHint() {
        try {
            var selector = ProxySelector.getDefault();
            if (selector == null) return "direct";
            var routes = selector.select(TOKEN_URL);
            if (routes.isEmpty()) return "unknown";
            return switch (routes.getFirst().type()) {
                case DIRECT -> "direct";
                case HTTP -> "http";
                case SOCKS -> "socks";
            };
        } catch (RuntimeException e) {
            return "unknown";
        }
    }

    private synchronized String accessToken() {
        var credential=current.get();
        if (credential==null) throw new UpstreamFailure("missing_credentials",null);
        Instant now=clock.instant();
        if (cachedToken!=null && now.isBefore(refreshAt) && credential.version()==cachedVersion
                && credential.appId().equals(cachedAppId)) return cachedToken;
        var fresh=fetchToken(credential);
        cachedToken=fresh.value();
        cachedAppId=credential.appId();
        cachedVersion=credential.version();
        refreshAt=now.plusSeconds(Math.min(7200,fresh.expiresIn())-Math.min(120,fresh.expiresIn()/2));
        return cachedToken;
    }

    private AccessToken fetchToken(WechatCredentials credential) {
        var reply=post(TOKEN_URL,Map.of("grant_type","client_credential","appid",credential.appId(),
            "secret",credential.secret(),"force_refresh",false));
        if (reply.has("errcode")) {
            int code=errorCode(reply);
            if (code!=0) throw new UpstreamFailure("upstream_errcode",null,code);
        }
        var token=reply.path("access_token");
        var expiry=reply.path("expires_in");
        if (!token.isTextual() || !token.textValue().matches("[A-Za-z0-9._-]{1,8192}")) {
            throw new UpstreamFailure("invalid_payload","access_token");
        }
        if (!expiry.isIntegralNumber() || !expiry.canConvertToInt() || expiry.intValue()<1) {
            throw new UpstreamFailure("invalid_payload","expires_in");
        }
        return new AccessToken(token.textValue(),expiry.intValue());
    }

    private record AccessToken(String value,int expiresIn) {
        @Override public String toString() { return "AccessToken[redacted]"; }
    }
    public record Verification(boolean passed,boolean templateChecked,String message,Integer wxCode,String checkedAt) {}
    private static final String TEMPLATE_URL="https://api.weixin.qq.com/wxaapi/newtmpl/gettemplate";
    private static final java.util.regex.Pattern KEYWORD=java.util.regex.Pattern.compile("\\{\\{([a-z]+[0-9]+)\\.DATA\\}\\}");

    /** 检查草稿凭据不使用也不改动投递缓存；不强制刷新 Token，不发送通知。 */
    public Verification verify(WechatCredentials credential,String templateId) {
        if (credential==null) return verification(false,false,"未配置有效的 AppID 和 AppSecret",null);
        boolean checkingTemplate=false;
        try {
            var token=fetchToken(credential);
            if (templateId==null || templateId.isEmpty()) return verification(true,false,"微信凭据校验通过",null);
            checkingTemplate=true;
            var reply=read(client.get().uri(URI.create(TEMPLATE_URL+"?access_token="+token.value())));
            int code=errorCode(reply);
            if (code!=0) throw new UpstreamFailure("upstream_errcode",null,code);
            var data=reply.path("data");
            if (!data.isArray()) throw new UpstreamFailure("invalid_payload","template_list");
            for (var template:data) {
                if (!templateId.equals(template.path("priTmplId").asText())) continue;
                var matcher=KEYWORD.matcher(template.path("content").asText());
                var keys=new java.util.HashSet<String>();
                while (matcher.find()) keys.add(matcher.group(1));
                return keys.equals(java.util.Set.of("thing26","time23"))
                    ? verification(true,true,"微信凭据和通知模板校验通过",null)
                    : verification(false,true,"模板字段须与当前发送逻辑一致：thing26、time23",null);
            }
            return verification(false,true,"在当前小程序的订阅模板列表中找不到该模板",null);
        } catch (UpstreamFailure e) {
            String message;
            if (e.errorCode==null) message="微信接口暂不可用，请检查服务器网络或代理";
            else message=switch (e.errorCode) {
                case 40001,40013,40125 -> "微信未接受凭据，请核对 AppID 和 AppSecret";
                case 40164 -> "微信拒绝访问，请检查服务器出口 IP 白名单";
                default -> "微信接口未通过检查，请在微信平台核对权限或额度";
            };
            return verification(false,checkingTemplate,message,e.errorCode);
        }
    }

    private Verification verification(boolean passed,boolean templateChecked,String message,Integer code) {
        return new Verification(passed,templateChecked,message,code,clock.instant().toString());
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
        final byte[] payload;
        try {
            // 先编码为 UTF-8 字节并明确长度，避免 HTTP/1.1 下以未知长度分块发送。
            payload = requestWriter.writeValueAsBytes(body);
        } catch (JsonProcessingException e) {
            throw new UpstreamFailure("request_json", null);
        }
        return read(client.post().uri(uri).contentType(MediaType.APPLICATION_JSON).contentLength(payload.length).body(payload));
    }

    private JsonNode read(RestClient.RequestHeadersSpec<?> request) {
        try {
            // 微信 JSON 也可能标记为 text/plain；先读文本，再按 JSON 解析。
            String raw = request.retrieve()
                .onStatus(status -> !status.is2xxSuccessful(), (upstream, response) -> {
                    throw new UpstreamFailure("http_status", response.getStatusCode().value(), null,
                        HttpHints.from(response.getHeaders()));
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

    private record HttpHints(String responseType, boolean via) {
        static HttpHints from(HttpHeaders headers) {
            // 只使用固定分类，不读取失败响应正文或记录任何原始响应头。
            String contentType = headers.getFirst(HttpHeaders.CONTENT_TYPE);
            String media = contentType == null ? "none" : contentType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
            String responseType = switch (media) {
                case "application/json", "text/plain", "text/html", "none" -> media;
                default -> "other";
            };
            return new HttpHints(responseType, headers.containsKey(HttpHeaders.VIA));
        }
    }

    private static final class UpstreamFailure extends RuntimeException {
        private final String reason;
        private final Object detail;
        private final Integer errorCode;
        private final HttpHints httpHints;

        UpstreamFailure(String reason, Object detail) { this(reason, detail, null); }

        UpstreamFailure(String reason, Object detail, Integer errorCode) { this(reason, detail, errorCode, null); }

        UpstreamFailure(String reason, Object detail, Integer errorCode, HttpHints httpHints) {
            this.reason=reason;
            this.detail=detail;
            this.errorCode=errorCode;
            this.httpHints=httpHints;
        }
    }
}
