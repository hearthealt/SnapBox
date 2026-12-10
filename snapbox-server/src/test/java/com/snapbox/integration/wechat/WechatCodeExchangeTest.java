package com.snapbox.integration.wechat;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.common.ApiResponse;
import com.snapbox.exception.ApiProblem;
import java.net.ConnectException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.MDC;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.UnknownContentTypeException;

@ExtendWith(OutputCaptureExtension.class)
class WechatCodeExchangeTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    static final WechatAuthSettings SETTINGS = new WechatAuthSettings("wx0000000000000000", "0".repeat(32));

    @Test
    void mapsOnlyScopedOpenidFromTheFakeUpstreamResponse() {
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        upstream.expect(requestTo("https://api.weixin.qq.com/sns/jscode2session?appid=" + SETTINGS.appId()
            + "&secret=" + SETTINGS.appSecret() + "&js_code=synthetic_code&grant_type=authorization_code"))
            .andRespond(withSuccess("""
                {"openid":"fixture-openid","session_key":"must-not-be-returned","unionid":"not-used"}
                """, MediaType.APPLICATION_JSON));
        var identity = new LiveWechatExchange(SETTINGS, rest, JSON).exchange("synthetic_code");
        assertEquals(new WechatCodeExchange.Identity(SETTINGS.appId(), "fixture-openid"), identity);
        upstream.verify();
    }

    @Test
    void acceptsPlainTextJsonOnlyOnTheWechatClient() {
        var code = "plain_json_code";
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        var exchange = new LiveWechatExchange(SETTINGS, rest, JSON);
        upstream.expect(requestTo(exchangeUrl(code))).andRespond(withSuccess("""
            {"openid":"fixture-openid","session_key":"must-not-be-returned"}
            """, MediaType.parseMediaType("text/plain;charset=UTF-8")));
        upstream.expect(requestTo("https://example.test/plain"))
            .andRespond(withSuccess("{\"openid\":\"fixture-openid\"}", MediaType.TEXT_PLAIN));

        assertEquals(new WechatCodeExchange.Identity(SETTINGS.appId(), "fixture-openid"), exchange.exchange(code));
        assertThrows(UnknownContentTypeException.class, () -> rest.build().get().uri("https://example.test/plain")
            .retrieve().body(LiveWechatExchange.WechatReply.class));
        upstream.verify();
    }

    @Test
    void rejectsNonJsonPlainTextWithoutLoggingTheResponse(CapturedOutput output) {
        var code = "bad_plain_text_code";
        var response = "private-upstream-plain-text";
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        upstream.expect(requestTo(exchangeUrl(code))).andRespond(withSuccess(response, MediaType.TEXT_PLAIN));
        var exchange = new LiveWechatExchange(SETTINGS, rest, JSON);

        assertEquals(50300, assertThrows(ApiProblem.class, () -> exchange.exchange(code)).code());
        assertTrue(output.getAll().contains("reason=response_read"));
        assertFalse(output.getAll().contains(response));
        assertFalse(output.getAll().contains(SETTINGS.appSecret()));
        assertFalse(output.getAll().contains(code));
        upstream.verify();
    }

    @Test
    void rejectsAnExpiredCodeWithoutRetryingOrReturningTheUpstreamMessage() {
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        upstream.expect(requestTo("https://api.weixin.qq.com/sns/jscode2session?appid=" + SETTINGS.appId()
            + "&secret=" + SETTINGS.appSecret() + "&js_code=expired_code&grant_type=authorization_code"))
            .andRespond(withSuccess("{\"errcode\":40163,\"errmsg\":\"private upstream diagnostic\"}", MediaType.TEXT_PLAIN));
        ApiProblem failure = assertThrows(ApiProblem.class,
            () -> new LiveWechatExchange(SETTINGS, rest, JSON).exchange("expired_code"));
        assertEquals("登录凭证无效或已过期", failure.getMessage());
        upstream.verify();
    }

    @Test
    void logsOnlyNumericWechatRejectionAndRequestId(CapturedOutput output) {
        var code = "single-use-fixture-code";
        var diagnostic = "message-that-must-not-be-logged";
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        upstream.expect(requestTo(exchangeUrl(code)))
            .andRespond(withSuccess("{\"errcode\":40125,\"errmsg\":\"" + diagnostic + "\"}", MediaType.APPLICATION_JSON));
        try (var ignored = MDC.putCloseable(ApiResponse.REQUEST_ID, "req_wechat_rejected")) {
            var failure = assertThrows(ApiProblem.class, () -> new LiveWechatExchange(SETTINGS, rest, JSON).exchange(code));
            assertEquals(50300, failure.code());
            assertEquals("服务暂不可用，请稍后重试", failure.getMessage());
        }
        upstream.verify();
        assertTrue(output.getAll().contains("requestId=req_wechat_rejected reason=upstream_errcode detail=40125"));
        assertFalse(output.getAll().contains(diagnostic));
        assertFalse(output.getAll().contains(SETTINGS.appSecret()));
        assertFalse(output.getAll().contains(code));
    }

    @Test
    void logsTransportFailureWithoutExceptionMessageOrUrl(CapturedOutput output) {
        var code = "transport-fixture-code";
        RestClient.Builder rest = RestClient.builder();
        MockRestServiceServer upstream = MockRestServiceServer.bindTo(rest).build();
        upstream.expect(requestTo(exchangeUrl(code)))
            .andRespond(request -> { throw new ConnectException("模拟包含敏感信息的错误：" + request.getURI()); });
        try (var ignored = MDC.putCloseable(ApiResponse.REQUEST_ID, "req_wechat_connection")) {
            var failure = assertThrows(ApiProblem.class, () -> new LiveWechatExchange(SETTINGS, rest, JSON).exchange(code));
            assertEquals(50300, failure.code());
        }
        upstream.verify();
        assertTrue(output.getAll().contains("requestId=req_wechat_connection reason=transport detail=ConnectException"));
        assertFalse(output.getAll().contains("模拟包含敏感信息的错误"));
        assertFalse(output.getAll().contains(SETTINGS.appSecret()));
        assertFalse(output.getAll().contains(code));
    }

    private static String exchangeUrl(String code) {
        return "https://api.weixin.qq.com/sns/jscode2session?appid=" + SETTINGS.appId()
            + "&secret=" + SETTINGS.appSecret() + "&js_code=" + code + "&grant_type=authorization_code";
    }

    @Test
    void missingCredentialsCannotIssueTokensAndRuntimeCanRepairThem() {
        var runtime = org.mockito.Mockito.mock(com.snapbox.config.runtime.RuntimeConfigService.class);
        var config = new WechatAuthConfiguration();
        var snapshot = new com.snapbox.config.runtime.RuntimeConfigService.Snapshot(0,null,SETTINGS.appId(),null,false,true);
        org.mockito.Mockito.when(runtime.current()).thenReturn(snapshot);
        var missing = config.wechatExchange(runtime, RestClient.builder(), JSON);
        assertEquals(50300, assertThrows(ApiProblem.class, () -> missing.exchange("synthetic_code")).code());
    }
}
