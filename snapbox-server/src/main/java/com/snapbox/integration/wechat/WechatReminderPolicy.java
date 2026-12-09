package com.snapbox.integration.wechat;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 一个部署实例只面向同一 AppID、模板和小程序版本。 */
@Component
public final class WechatReminderPolicy {
    private final boolean enabled;
    private final String appId;
    private final String templateId;
    private final String targetState;

    WechatReminderPolicy(WechatAuthSettings auth,
                         @Value("${snapbox.wechat-reminders.enabled}") boolean enabled,
                         @Value("${snapbox.wechat-reminders.template-id}") String templateId,
                         @Value("${snapbox.wechat-reminders.target-state}") String targetState) {
        if (enabled && (auth.appId() == null || !auth.appId().matches("wx[0-9a-fA-F]{16}")
                || auth.appSecret() == null || !auth.appSecret().matches("[A-Za-z0-9]{32}"))) {
            throw new IllegalStateException("启用微信提醒前须配置真实小程序登录凭据");
        }
        if (enabled && (!templateId.matches("[A-Za-z0-9_-]{1,128}") || !targetState.matches("developer|trial|formal"))) {
            throw new IllegalStateException("微信提醒模板 ID 或目标版本配置不正确");
        }
        this.enabled=enabled;
        this.appId=auth.appId();
        this.templateId=templateId;
        this.targetState=targetState;
    }

    public boolean enabled() { return enabled; }
    public String templateFor(String accountAppId) { return enabled && appId.equals(accountAppId) ? templateId : null; }
    public String targetState() { return targetState; }
}
