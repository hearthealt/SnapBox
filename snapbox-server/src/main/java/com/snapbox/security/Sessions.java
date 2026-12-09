package com.snapbox.security;

import com.snapbox.entity.UserAccount;
import com.snapbox.mapper.SessionMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 令牌为不可预测的随机值；服务端只保存摘要，重启不影响未过期会话。 */
@Component
public class Sessions {
    private static final long TTL_SECONDS = 7 * 24 * 60 * 60;
    private final SecureRandom random = new SecureRandom();
    private final SessionMapper sessions;
    private final Clock clock;

    Sessions(SessionMapper sessions, Clock clock) {
        this.sessions = sessions;
        this.clock = clock;
    }

    public Issued issue(long userId) {
        // 每次登录生成新令牌，退出时只撤销该设备的这次会话。
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        Instant expiresAt = now.plusSeconds(TTL_SECONDS);
        sessions.insert(digest(token), userId, utc(now), utc(expiresAt));
        return new Issued(token, expiresAt);
    }

    public UserAccount activeAccount(String token) {
        return sessions.activeAccount(digest(token), utc(clock.instant()));
    }

    public void revoke(String token) {
        sessions.revoke(digest(token));
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 60_000)
    public void sweepExpired() {
        sessions.deleteExpired(utc(clock.instant()));
    }

    private static LocalDateTime utc(Instant at) {
        return LocalDateTime.ofInstant(at.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    private static byte[] digest(String token) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("运行环境缺少 SHA-256", e);
        }
    }

    public record Issued(String token, Instant expiresAt) {}
}
