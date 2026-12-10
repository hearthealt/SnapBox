package com.snapbox.admin.service;

import com.snapbox.admin.mapper.AdminSessionMapper;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.exception.ApiProblem;
import com.snapbox.security.SessionTokens;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AdminSessions {
    private static final Logger log=LoggerFactory.getLogger(AdminSessions.class);
    private final AdminSessionMapper sessions;
    private final AdminAccounts accounts;
    private final RuntimeConfigService runtime;
    private final Clock clock;

    public AdminSessions(AdminSessionMapper sessions,AdminAccounts accounts,RuntimeConfigService runtime,Clock clock) {
        this.sessions=sessions; this.accounts=accounts; this.runtime=runtime; this.clock=clock;
    }

    public record Issued(String token,Duration lifetime) {
        @Override public String toString() { return "Issued[redacted]"; }
    }

    @Transactional
    public Issued issue(long id,String previousToken,String requestId) {
        Duration lifetime=Duration.ofHours(runtime.current().settings().adminSessionHours());
        Instant now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        String token=SessionTokens.randomToken();
        // 签发时就确定到期时间；配置发布不续期，也不强制退出旧会话。
        if (sessions.insert(SessionTokens.digest(token),id,utc(now),utc(now.plus(lifetime)))!=1) throw ApiProblem.unauthorized();
        if (SessionTokens.valid(previousToken)) sessions.delete(SessionTokens.digest(previousToken));
        accounts.recordLogin(id,requestId);
        return new Issued(token,lifetime);
    }

    public Principal active(String token) {
        return SessionTokens.valid(token)?sessions.active(SessionTokens.digest(token),utc(clock.instant())):null;
    }

    @Transactional
    public void revoke(String token,long id,String requestId) {
        if (SessionTokens.valid(token)) sessions.delete(SessionTokens.digest(token));
        accounts.audit(id,"LOGOUT","SUCCESS","管理员已退出",requestId);
    }

    @Scheduled(initialDelay=120_000,fixedDelay=900_000)
    public void sweepExpired() {
        if (!accounts.enabled()) return;
        try { sessions.deleteExpired(utc(clock.instant())); }
        catch (DataAccessException e) { log.warn("管理会话清理失败，请核对 sb_admin_session 表和数据库连接 reason={}",e.getClass().getSimpleName()); }
    }

    private static LocalDateTime utc(Instant value) {
        return LocalDateTime.ofInstant(value.truncatedTo(ChronoUnit.MILLIS),ZoneOffset.UTC);
    }
}
