package com.snapbox.config.runtime;

import com.fasterxml.jackson.annotation.JsonIgnoreType;

/** 只在后端微信客户端内部使用；禁止序列化或在日志中展开。 */
@JsonIgnoreType
public record WechatCredentials(String appId, String secret, long version) {
    public static boolean validAppId(String value) { return value!=null && value.matches("wx[0-9a-fA-F]{16}"); }
    public static boolean validSecret(String value) { return value!=null && value.matches("[A-Za-z0-9]{32}"); }
    public static WechatCredentials of(String appId,String secret,long version) {
        return validAppId(appId) && validSecret(secret) ? new WechatCredentials(appId,secret,version) : null;
    }
    @Override public String toString() { return "WechatCredentials[redacted]"; }
}
