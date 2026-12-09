package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.snapbox.exception.ApiProblem;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class RecordCursorsTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-08T08:00:00Z"), ZoneOffset.UTC);
    private static final LocalDateTime ROW_TIME = LocalDateTime.parse("2026-12-08T07:59:48.123");
    private static final long OWNER = 7L;
    private static final long ID = 9_007_199_254_740_993L;
    // 合成测试密钥只用来验证跨实例读取，不可用于部署。
    private static final String TEST_SECRET = Base64.getEncoder().encodeToString(new byte[32]);

    @Test
    void fixedKeyRoundTripsTimestampAndBigintIdAcrossInstances() {
        var cursor = cursors(CLOCK).next(OWNER, ROW_TIME, ID);
        assertEquals(new RecordCursors.Position(ROW_TIME, ID), cursors(CLOCK).read(OWNER, cursor));
    }

    @Test
    void rejectsTamperingAndUseByAnotherAccount() {
        var cursors = cursors(CLOCK);
        String original = cursors.next(OWNER, ROW_TIME, ID);
        byte[] bytes = Base64.getUrlDecoder().decode(original);
        // 保持编码合法，只改一位签名，确认失败不是因为格式校验。
        bytes[bytes.length - 1] ^= 1;
        String tampered = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        assertEquals(40002, assertThrows(ApiProblem.class, () -> cursors.read(OWNER, tampered)).code());
        assertEquals(40002, assertThrows(ApiProblem.class, () -> cursors.read(OWNER + 1, original)).code());
    }

    @Test
    void expiresAtTheTwentyMinuteBoundary() {
        String cursor = cursors(CLOCK).next(OWNER, ROW_TIME, ID);
        Clock before = Clock.offset(CLOCK, Duration.ofMinutes(20).minusSeconds(1));
        Clock atExpiry = Clock.offset(CLOCK, Duration.ofMinutes(20));
        assertEquals(ID, cursors(before).read(OWNER, cursor).id());
        assertEquals(40002, assertThrows(ApiProblem.class, () -> cursors(atExpiry).read(OWNER, cursor)).code());
    }

    @Test
    void testAndProdRequireAnExplicitValidKey() {
        MockEnvironment env = new MockEnvironment();
        for (String profile : new String[] {"test", "prod"}) {
            env.setActiveProfiles(profile);
            assertThrows(IllegalStateException.class, () -> new RecordCursors(CLOCK, "", env));
            assertThrows(IllegalStateException.class, () -> new RecordCursors(CLOCK, "not-base64!", env));
            String tooShort = Base64.getEncoder().encodeToString(new byte[31]);
            assertThrows(IllegalStateException.class, () -> new RecordCursors(CLOCK, tooShort, env));
        }
    }

    private static RecordCursors cursors(Clock clock) {
        return new RecordCursors(clock, TEST_SECRET, new MockEnvironment());
    }
}
