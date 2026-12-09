package com.snapbox.service.impl;

import com.snapbox.exception.ApiProblem;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

@Component
final class RecordCursors {
    // 签名范围包含端点、固定筛选条件和版本，不能把其他接口的游标拿到此列表使用。
    private static final byte[] DOMAIN = "snapbox:records:list:live-unarchived:v1:".getBytes(StandardCharsets.US_ASCII);
    private static final int PAYLOAD_BYTES = 1 + 4 * Long.BYTES;
    private static final int TOKEN_BYTES = PAYLOAD_BYTES + 32;
    private static final Duration TTL = Duration.ofMinutes(20);
    private static final Base64.Encoder ENCODE = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODE = Base64.getUrlDecoder();

    private final Clock clock;
    private final SecretKeySpec key;

    RecordCursors(Clock clock, @Value("${snapbox.records.cursor-secret:}") String secret, Environment environment) {
        this.clock = clock;
        byte[] bytes;
        if (secret.isBlank()) {
            if (environment.acceptsProfiles(Profiles.of("test | prod"))) {
                throw new IllegalStateException("test/prod 环境必须配置 SNAPBOX_CURSOR_SECRET");
            }
            // 本地可用进程临时密钥；重启后旧游标需要从第一页重新加载。
            bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
        } else {
            try {
                bytes = Base64.getDecoder().decode(secret);
            } catch (IllegalArgumentException invalid) {
                throw new IllegalStateException("SNAPBOX_CURSOR_SECRET 必须是标准 Base64 编码");
            }
            if (bytes.length < 32 || bytes.length > 64) {
                throw new IllegalStateException("SNAPBOX_CURSOR_SECRET 解码后须为 32 到 64 字节");
            }
        }
        key = new SecretKeySpec(bytes, "HmacSHA256");
    }

    String next(long owner, LocalDateTime time, long id) { return next(owner,time,id,""); }
    String next(long owner, LocalDateTime time, long id, String scope) {
        byte[] payload = ByteBuffer.allocate(PAYLOAD_BYTES).put((byte) 1).putLong(owner)
            .putLong(clock.instant().plus(TTL).getEpochSecond()).putLong(time.toInstant(ZoneOffset.UTC).toEpochMilli())
            .putLong(id).array();
        return ENCODE.encodeToString(ByteBuffer.allocate(TOKEN_BYTES).put(payload).put(sign(payload,scope)).array());
    }

    Position read(long owner, String token) { return read(owner,token,""); }
    Position read(long owner, String token, String scope) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{87}")) throw ApiProblem.badCursor();
        byte[] bytes;
        try { bytes = DECODE.decode(token); } catch (IllegalArgumentException invalid) { throw ApiProblem.badCursor(); }
        if (bytes.length != TOKEN_BYTES || !ENCODE.encodeToString(bytes).equals(token)) throw ApiProblem.badCursor();
        byte[] payload = Arrays.copyOf(bytes, PAYLOAD_BYTES);
        if (!MessageDigest.isEqual(sign(payload,scope), Arrays.copyOfRange(bytes, PAYLOAD_BYTES, TOKEN_BYTES))) {
            throw ApiProblem.badCursor();
        }
        ByteBuffer data = ByteBuffer.wrap(payload);
        if (data.get() != 1 || data.getLong() != owner || data.getLong() <= clock.instant().getEpochSecond()) {
            throw ApiProblem.badCursor();
        }
        LocalDateTime time = LocalDateTime.ofInstant(Instant.ofEpochMilli(data.getLong()), ZoneOffset.UTC);
        long id = data.getLong();
        if (id <= 0) throw ApiProblem.badCursor();
        return new Position(time, id);
    }

    private byte[] sign(byte[] payload, String scope) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            mac.update(DOMAIN);
            mac.update(scope.getBytes(StandardCharsets.UTF_8));
            return mac.doFinal(payload);
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException("运行环境必须支持 HmacSHA256", impossible);
        }
    }

    record Position(LocalDateTime time, long id) {}
}
