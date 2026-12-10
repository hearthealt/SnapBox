package com.snapbox.integration.wechat;

import com.snapbox.config.runtime.RuntimeConfigService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 订阅授权和投递匹配当前生效的 AppID、模板和部署目标版本。 */
@Component
public final class WechatReminderPolicy {
    private final RuntimeConfigService runtime;
    private final String targetState;

    WechatReminderPolicy(RuntimeConfigService runtime,
                         @Value("${snapbox.wechat-reminders.target-state:formal}") String targetState) {
        if (!targetState.matches("developer|trial|formal")) throw new IllegalStateException("微信提醒目标版本配置不正确");
        this.runtime=runtime;
        this.targetState=targetState;
    }

    public boolean enabled() {
        var config=runtime.current();
        return config.settings().remindersEnabled() && config.credential()!=null && config.readable();
    }
    public String templateFor(String accountAppId) {
        var config=runtime.current();
        return config.readable() && config.settings().remindersEnabled() && config.credential()!=null
            && config.appId().equals(accountAppId) ? config.settings().reminderTemplateId() : null;
    }
    public String targetState() { return targetState; }
}