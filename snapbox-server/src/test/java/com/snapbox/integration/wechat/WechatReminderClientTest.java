package com.snapbox.integration.wechat;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.entity.ReminderDelivery.Status;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpTimeoutException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.ClientHttpRequest;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

@ExtendWith(OutputCaptureExtension.class)
class WechatReminderClientTest {
    private static final String TOKEN = "https://api.weixin.qq.com/cgi-bin/stable_token";
    private static final String ACCESS_TOKEN = "synthetic-token";
    private static final String SEND = "https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=" + ACCESS_TOKEN;
    private static final String SECRET = "0".repeat(32);
    private static final String PRIVATE_DIAGNOSTIC = "synthetic-private-diagnostic";
    private static final LocalDateTime DUE = LocalDateTime.of(2026, 12, 10, 1, 5);
    private MockRestServiceServer server;
    private WechatReminderClient client;

    @BeforeEach
    void setup() {
        var builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        var auth = new WechatAuthSettings("wx0000000000000001", SECRET);
        client = new WechatReminderClient(auth, builder.build(), new ObjectMapper(),
            Clock.fixed(Instant.parse("2026-12-10T01:05:00Z"), ZoneOffset.UTC));
    }

    @Test
    void usesExactTemplateFieldsPrivateLabelAndRecordLinkAndReusesToken() {
        server.expect(requestTo(TOKEN)).andExpect(method(HttpMethod.POST))
            .andExpect(WechatReminderClientTest::fixedJsonLength)
            .andExpect(jsonPath("$.grant_type").value("client_credential"))
            .andExpect(jsonPath("$.appid").value("wx0000000000000001"))
            .andExpect(jsonPath("$.force_refresh").value(false))
            .andRespond(withSuccess("{\"access_token\":\"synthetic-token\",\"expires_in\":7200}", MediaType.TEXT_PLAIN));
        server.expect(requestTo(SEND)).andExpect(method(HttpMethod.POST))
            .andExpect(WechatReminderClientTest::fixedJsonLength)
            .andExpect(jsonPath("$.touser").value("fixture-recipient"))
            .andExpect(jsonPath("$.template_id").value("fixture-template"))
            .andExpect(jsonPath("$.miniprogram_state").value("developer"))
            .andExpect(jsonPath("$.page").value("pages/records/detail?id=42"))
            .andExpect(jsonPath("$.data.thing26.value").value("收纳事项提醒"))
            .andExpect(jsonPath("$.data.time23.value").value("2026年12月10日 09:05"))
            .andRespond(withSuccess("{\"errcode\":0}", MediaType.TEXT_PLAIN));
        server.expect(requestTo(SEND)).andRespond(withSuccess("{\"errcode\":43101}", MediaType.APPLICATION_JSON));
        assertEquals(new WechatReminderClient.Result(Status.SENT, 0), send());
        assertEquals(new WechatReminderClient.Result(Status.FAILED, 43101), send());
        server.verify();
    }

    @Test
    void checksDraftTemplateAndNeverCreatesADelivery(CapturedOutput output) {
        var draft=com.snapbox.config.runtime.WechatCredentials.of("wx0000000000000001",SECRET,0);
        String list="https://api.weixin.qq.com/wxaapi/newtmpl/gettemplate?access_token="+ACCESS_TOKEN;
        for (String fields : new String[]{"{{thing26.DATA}} {{time23.DATA}}", "{{thing3.DATA}} {{time23.DATA}}"}) {
            server.expect(requestTo(TOKEN)).andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.force_refresh").value(false))
                .andRespond(withSuccess("{\"access_token\":\""+ACCESS_TOKEN+"\",\"expires_in\":7200}",MediaType.TEXT_PLAIN));
            server.expect(requestTo(list)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("{\"errcode\":0,\"data\":[{\"priTmplId\":\"test-template\",\"content\":\""+fields+"\"}]}",MediaType.TEXT_PLAIN));
        }
        assertTrue(client.verify(draft,"test-template").passed());
        var mismatch=client.verify(draft,"test-template");
        assertFalse(mismatch.passed());
        assertTrue(mismatch.templateChecked());
        assertFalse(mismatch.toString().contains(ACCESS_TOKEN));
        assertFalse(output.toString().contains(ACCESS_TOKEN));
        server.verify();
    }

    @Test
    void noSendWithoutServiceCredential(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withSuccess(
            "{\"errcode\":40125,\"errmsg\":\"" + PRIVATE_DIAGNOSTIC + "\"}", MediaType.TEXT_PLAIN));
        assertEquals(new WechatReminderClient.Result(Status.FAILED, 40125), send());
        verifySafeLog(output, "reason=upstream_errcode detail=null wxCode=40125");
    }

    @Test
    void recordsNonSuccessHttpStatusesWithoutUsingResponseBodyOrRedirect(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withStatus(HttpStatus.BAD_GATEWAY).body(PRIVATE_DIAGNOSTIC));
        server.expect(requestTo(TOKEN)).andRespond(withStatus(HttpStatus.FOUND)
            .location(URI.create("https://example.invalid/" + PRIVATE_DIAGNOSTIC)));
        assertEquals(new WechatReminderClient.Result(Status.FAILED, null), send());
        assertEquals(new WechatReminderClient.Result(Status.FAILED, null), send());
        verifySafeLog(output, "reason=http_status detail=502 wxCode=null", "reason=http_status detail=302 wxCode=null");
    }

    @Test
    void classifiesHttp412WithoutLeakingHeadersOrBody(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withStatus(HttpStatus.PRECONDITION_FAILED)
            .contentType(MediaType.TEXT_HTML).header("Via", PRIVATE_DIAGNOSTIC).body(PRIVATE_DIAGNOSTIC));
        server.expect(requestTo(TOKEN)).andRespond(withStatus(HttpStatus.PRECONDITION_FAILED)
            .contentType(MediaType.valueOf("application/x-" + PRIVATE_DIAGNOSTIC)).body(PRIVATE_DIAGNOSTIC));
        assertEquals(new WechatReminderClient.Result(Status.FAILED, null), send());
        client.checkAccessToken();
        verifySafeLog(output,
            "reason=http_status detail=412 wxCode=null trigger=schedule responseType=text/html via=true jvmProxyHint=",
            "reason=http_status detail=412 wxCode=null trigger=startup responseType=other via=false jvmProxyHint=");
    }

    @Test
    void startupCheckOnlyFetchesTokenAndMakesItAvailableForFutureReminders(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andExpect(WechatReminderClientTest::fixedJsonLength)
            .andRespond(withSuccess("{\"access_token\":\"" + ACCESS_TOKEN + "\",\"expires_in\":7200}", MediaType.APPLICATION_JSON));
        client.checkAccessToken();
        client.checkAccessToken(); // 自检复用普通凭据缓存，不重复发请求。
        verifySafeLog(output, "微信提醒取凭据自检通过（未发送通知）");
    }

    @Test
    void distinguishesEmptyNonJsonAndIncompleteTokenResponses(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withNoContent());
        server.expect(requestTo(TOKEN)).andRespond(withSuccess("<html>" + PRIVATE_DIAGNOSTIC + "</html>", MediaType.TEXT_HTML));
        server.expect(requestTo(TOKEN)).andRespond(withSuccess("{\"access_token\":\"" + ACCESS_TOKEN + "\"}", MediaType.APPLICATION_JSON));
        for (int i = 0; i < 3; i++) assertEquals(new WechatReminderClient.Result(Status.FAILED, null), send());
        verifySafeLog(output, "reason=empty_response detail=null", "reason=invalid_json detail=null", "reason=invalid_payload detail=expires_in");
    }

    @Test
    void recordsTokenTransportFailureWithoutExceptionMessage(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(request -> { throw new HttpTimeoutException(PRIVATE_DIAGNOSTIC); });
        assertEquals(new WechatReminderClient.Result(Status.FAILED, null), send());
        verifySafeLog(output, "reason=transport detail=HttpTimeoutException wxCode=null");
    }

    @Test
    void networkFailureAfterSendStartsIsUnknownAndIsNotRetried(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withSuccess("{\"access_token\":\"synthetic-token\",\"expires_in\":7200}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(SEND)).andRespond(request -> { throw new IOException(PRIVATE_DIAGNOSTIC + " " + request.getURI()); });
        assertEquals(new WechatReminderClient.Result(Status.UNKNOWN, null), send());
        verifySafeLog(output, "recordId=42 reason=transport detail=IOException");
    }

    @Test
    void doesNotConfirmSendWhenSuccessJsonIsFollowedByUnexpectedContent(CapturedOutput output) {
        server.expect(requestTo(TOKEN)).andRespond(withSuccess("{\"access_token\":\"synthetic-token\",\"expires_in\":7200}", MediaType.APPLICATION_JSON));
        server.expect(requestTo(SEND)).andRespond(withSuccess("{\"errcode\":0}" + PRIVATE_DIAGNOSTIC, MediaType.TEXT_PLAIN));
        assertEquals(new WechatReminderClient.Result(Status.UNKNOWN, null), send());
        verifySafeLog(output, "recordId=42 reason=invalid_json detail=null");
    }

    private static void fixedJsonLength(ClientHttpRequest request) {
        var mock = (MockClientHttpRequest) request;
        int actualBytes = mock.getBodyAsBytes().length;
        assertTrue(actualBytes > 0);
        assertEquals((long) actualBytes, request.getHeaders().getContentLength());
        assertEquals(MediaType.APPLICATION_JSON, request.getHeaders().getContentType());
    }

    private void verifySafeLog(CapturedOutput output, String... fragments) {
        server.verify();
        var text = output.getAll();
        for (String fragment : fragments) assertTrue(text.contains(fragment), fragment);
        assertFalse(text.contains(SECRET));
        assertFalse(text.contains(ACCESS_TOKEN));
        assertFalse(text.contains(PRIVATE_DIAGNOSTIC));
        assertFalse(text.contains("fixture-recipient"));
    }

    private WechatReminderClient.Result send() {
        return client.prepare().send("fixture-recipient", "fixture-template", "developer", 42, DUE, ZoneId.of("Asia/Shanghai"));
    }
}
