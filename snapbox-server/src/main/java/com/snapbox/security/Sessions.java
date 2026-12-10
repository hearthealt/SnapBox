package com.snapbox.security;

import com.snapbox.entity.UserAccount;
import com.snapbox.mapper.SessionMapper;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 令牌为不可预测的随机值；服务端只保存摘要，重启不影响未过期会话。 */
@Component
public class Sessions {
    private final SessionMapper sessions;
    private final Clock clock;

    Sessions(SessionMapper sessions, Clock clock) {
        this.sessions = sessions;
        this.clock = clock;
    }

    public Issued issue(long userId, int days) {
        // 每次登录生成新令牌，退出时只撤销该设备的这次会话。
        String token = SessionTokens.randomToken();
        Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        Instant expiresAt = now.plus(days, ChronoUnit.DAYS);
        sessions.insert(SessionTokens.digest(token), userId, utc(now), utc(expiresAt));
        return new Issued(token, expiresAt);
    }

    public UserAccount activeAccount(String token) {
        return sessions.activeAccount(SessionTokens.digest(token), utc(clock.instant()));
    }

    public void revoke(String token) {
        sessions.revoke(SessionTokens.digest(token));
    }

    @Scheduled(initialDelay = 60_000, fixedDelay = 60_000)
    public void sweepExpired() {
        sessions.deleteExpired(utc(clock.instant()));
    }

    private static LocalDateTime utc(Instant at) {
        return LocalDateTime.ofInstant(at.truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }

    public record Issued(String token, Instant expiresAt) {}
}
