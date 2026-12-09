package com.snapbox.service.impl;

import com.snapbox.dto.AuthDtos;
import com.snapbox.entity.UserAccount;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.wechat.WechatCodeExchange;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.AuthScope;
import com.snapbox.security.Sessions;
import com.snapbox.service.AuthService;
import java.io.InputStream;
import java.io.IOException;
import com.snapbox.mapper.AttachmentMapper;
import com.snapbox.storage.LocalMediaStorage;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AuthServiceImpl implements AuthService {
    private final WechatCodeExchange exchange;
    private final UserMapper users;
    private final Sessions sessions;
    private final Clock clock;
    private final AttachmentMapper media;
    private final LocalMediaStorage storage;
    private final TransactionTemplate accountTransaction;

    AuthServiceImpl(WechatCodeExchange exchange, UserMapper users, Sessions sessions, Clock clock,
                    PlatformTransactionManager transactions, AttachmentMapper media, LocalMediaStorage storage) {
        this.media=media; this.storage=storage;
        this.exchange = exchange;
        this.users = users;
        this.sessions = sessions;
        this.clock = clock;
        this.accountTransaction = new TransactionTemplate(transactions);
        this.accountTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Override
    public AuthDtos.Login login(AuthDtos.LoginRequest request) {
        if (request.code() == null || !request.code().matches("[A-Za-z0-9_-]{1,128}")) {
            throw ApiProblem.badRequest("缺少有效的微信登录凭证");
        }
        // 先在事务外请求微信，避免等待网络时占用数据库连接或锁。
        WechatCodeExchange.Identity identity = exchange.exchange(request.code());
        AuthScope scope = accountTransaction.execute(status -> {
            LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
            users.upsertIdentity(identity.appId(), identity.openid(), now);
            return requireActive(users.activeByIdentity(identity.appId(), identity.openid()));
        });
        // 账号事务提交后才签发令牌；数据库回滚时不产生可用会话。
        Sessions.Issued issued = sessions.issue(scope.userId());
        // 登录响应提供基础资料，头像由随后带 Bearer 的资料请求读取。
        var user = new AuthDtos.Profile(Long.toString(scope.userId()), scope.nickname(), scope.zoneId(), null);
        return new AuthDtos.Login(issued.token(), "Bearer", issued.expiresAt(), user);
    }

    @Override
    public AuthScope authenticate(String token) {
        return requireActive(sessions.activeAccount(token));
    }

    @Override
    public AuthDtos.Profile profile(AuthScope scope) {
        var row = users.profile(scope.userId());
        if (row == null) throw ApiProblem.unauthorized();
        String path = row.avatarPath()==null?null:"/api/v1/user/profile/avatar";
        return new AuthDtos.Profile(Long.toString(row.id()),row.nickname(),row.zoneId(),path);
    }

    @Override
    public AuthDtos.Profile updateProfile(AuthScope scope, String nickname, InputStream avatar) {
        // 在事务外限制并处理头像；账号范围由鉴权生成，不接收客户端指定的 ID。
        String name = ProfileDraft.nickname(nickname);
        byte[] jpeg = ProfileDraft.avatar(avatar);
        if (name == null && jpeg == null) throw ApiProblem.badRequest("没有要更新的资料");
        var now=LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
        String next=jpeg==null?null:storage.key("avatars","jpg",clock.instant());
        if (next!=null) {
            // 失败或进程中断时，未提交的新头像由清理队列回收。
            media.queue(next,now.plusHours(1));
            try { storage.write(next,jpeg); }
            catch (IOException e) { throw ApiProblem.unavailable(); }
        }
        return accountTransaction.execute(status -> {
            requireActive(users.lockActive(scope.userId()));
            var previous=users.profile(scope.userId());
            users.updateProfile(scope.userId(),name,next,now);
            if (next!=null) {
                media.unqueue(next);
                if (previous.avatarPath()!=null) media.queue(previous.avatarPath(),now.plusMinutes(2));
            }
            return profile(scope);
        });
    }

    @Override
    public java.nio.file.Path avatar(AuthScope scope) {
        var row=users.profile(scope.userId());
        if (row==null) throw ApiProblem.notFound();
        return storage.read(row.avatarPath());
    }

    @Override
    public AuthDtos.Logout logout(String token) {
        sessions.revoke(token);
        return new AuthDtos.Logout(true);
    }

    private static AuthScope requireActive(UserAccount account) {
        if (account == null) throw ApiProblem.unauthorized();
        return new AuthScope(account.id(), account.nickname(), account.zoneId(), account.appId());
    }
}
