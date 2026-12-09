package com.snapbox.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;

/** 对外的登录、退出和个人资料字段，不包含微信身份或数据库状态。 */
public final class AuthDtos {
    private AuthDtos() {}

    public record LoginRequest(String code) {}
    public record Login(String token, String tokenType, Instant expiresAt, Profile user, boolean profileComplete) {}
    public record Logout(boolean loggedOut) {}
    public record AccountDeletion(boolean deleted) {}
    public record ProfileEdit(String nickname, String zoneId) {}
    public record Profile(String id, String nickname, String zoneId,
                          @JsonInclude(JsonInclude.Include.NON_NULL) String avatarPath) {}
}
