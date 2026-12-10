package com.snapbox.service.impl;

import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.config.runtime.WechatCredentials;
import com.snapbox.dto.AuthDtos;
import com.snapbox.entity.UserAccount;
import com.snapbox.entity.UserProfile;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.wechat.WechatCodeExchange;
import com.snapbox.mapper.AccountRemovalMapper;
import com.snapbox.mapper.AttachmentMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.AuthScope;
import com.snapbox.security.Sessions;
import com.snapbox.service.AuthService;
import com.snapbox.storage.LocalMediaStorage;
import java.io.IOException;
import java.io.InputStream;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.ZoneId;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AuthServiceImpl implements AuthService {
    private static final Set<String> ZONES = ZoneId.getAvailableZoneIds();
    private final WechatCodeExchange exchange;
    private final UserMapper users;
    private final Sessions sessions;
    private final Clock clock;
    private final AttachmentMapper media;
    private final AccountRemovalMapper removal;
    private final LocalMediaStorage storage;
    private final TransactionTemplate accountTransaction;
    private final RuntimeConfigService runtime;

    AuthServiceImpl(WechatCodeExchange exchange, UserMapper users, Sessions sessions, Clock clock,
                    PlatformTransactionManager transactions, AttachmentMapper media, LocalMediaStorage storage,
                    AccountRemovalMapper removal, RuntimeConfigService runtime) {
        this.runtime=runtime;
        this.media=media; this.storage=storage; this.removal=removal;
        this.exchange = exchange;
        this.users = users;
        this.sessions = sessions;
        this.clock = clock;
        this.accountTransaction = new TransactionTemplate(transactions);
        this.accountTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    @Override
    public AuthDtos.Login login(AuthDtos.LoginRequest request) {
        var config = runtime.current();
        if (!config.readable()) throw ApiProblem.unavailable();
        if (!config.settings().loginEnabled()) {
            throw new ApiProblem(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,50301,"小程序微信登录已暂停");
        }
        // 先在事务外请求微信，避免等待网络时占用数据库连接或锁。
        var identity = verifyWechat(request, config.credential());
        return accountTransaction.execute(status -> {
            if (config.settings().registrationEnabled()) users.upsertIdentity(identity.appId(), identity.openid(), now());
            else users.touchIdentity(identity.appId(), identity.openid(), now());
            var row = users.profileByIdentity(identity.appId(), identity.openid());
            if (row == null && !config.settings().registrationEnabled()) {
                throw new ApiProblem(org.springframework.http.HttpStatus.FORBIDDEN,40301,"暂未开放新用户注册");
            }
            if (row == null) throw ApiProblem.unauthorized();
            // 与账号锁同事务签发，注销不能插在建号与签发之间；提交后才返回令牌。
            var issued = sessions.issue(row.id(), config.settings().miniappSessionDays());
            // 登录直接返回当前资料；已保存的头像只下发鉴权路由，不下发磁盘路径。
            var user = toProfile(row);
            return new AuthDtos.Login(issued.token(), "Bearer", issued.expiresAt(), user,
                user.avatarPath() != null && !user.nickname().isBlank());
        });
    }

    private WechatCodeExchange.Identity verifyWechat(AuthDtos.LoginRequest request, WechatCredentials credentials) {
        if (request.code() == null || !request.code().matches("[A-Za-z0-9_-]{1,128}")) {
            throw ApiProblem.badRequest("缺少有效的微信登录凭证");
        }
        return exchange.exchange(request.code(), credentials);
    }

    @Override
    public AuthDtos.AccountDeletion deleteAccount(AuthScope scope, AuthDtos.LoginRequest proof) {
        // 凭证仅用于确认当前微信身份，不走登录接口，更不能据此建号。
        var identity = verifyWechat(proof, runtime.current().credential());
        long owner = scope.userId();
        return accountTransaction.execute(status -> {
            requireActive(users.lockActive(owner));
            var verified = users.profileByIdentity(identity.appId(), identity.openid());
            if (verified == null || verified.id() != owner) throw ApiProblem.invalidInput("当前微信身份与待注销账号不一致");
            var previous = users.profile(owner);
            var eligible = now().plusMinutes(2);
            removal.queueAttachments(owner, eligible);
            if (previous.avatarPath() != null) media.queue(previous.avatarPath(), eligible);
            removal.deleteAttachments(owner);
            removal.deleteRecords(owner);
            removal.deleteTags(owner);
            removal.deleteReceipts(owner);
            if (removal.deleteAccount(owner) != 1) throw ApiProblem.unauthorized();
            return new AuthDtos.AccountDeletion(true);
        });
    }

    @Override
    public AuthScope authenticate(String token) {
        return requireActive(sessions.activeAccount(token));
    }

    @Override
    public AuthDtos.Profile profile(AuthScope scope) {
        var row = users.profile(scope.userId());
        if (row == null) throw ApiProblem.unauthorized();
        return toProfile(row);
    }

    private static AuthDtos.Profile toProfile(UserProfile row) {
        String path = row.avatarPath()==null?null:"/api/v1/user/profile/avatar";
        return new AuthDtos.Profile(Long.toString(row.id()),row.nickname(),row.zoneId(),path);
    }

    @Override
    public AuthDtos.Profile updateProfile(AuthScope scope, String nickname, String zoneId, InputStream avatar) {
        // 在事务外限制并处理头像；账号范围由鉴权生成，不接收客户端指定的 ID。
        String name = ProfileDraft.nickname(nickname);
        if (zoneId != null && (zoneId.length() > 64 || !ZONES.contains(zoneId))) throw ApiProblem.invalidInput("时区无效");
        byte[] jpeg = ProfileDraft.avatar(avatar);
        if (name == null && jpeg == null && zoneId == null) throw ApiProblem.badRequest("没有要更新的资料");
        var now=now();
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
            users.updateProfile(scope.userId(),name,next,zoneId,now);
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

    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC); }

    private static AuthScope requireActive(UserAccount account) {
        if (account == null) throw ApiProblem.unauthorized();
        return new AuthScope(account.id(), account.nickname(), account.zoneId(), account.appId());
    }
}
