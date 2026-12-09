package com.snapbox.security;

/** 由服务端验证会话和账号状态后生成，不从请求体读取。 */
public record AuthScope(long userId, String nickname, String zoneId, String appId) {
    public static final String ATTRIBUTE = "snapbox.auth.scope";
}
