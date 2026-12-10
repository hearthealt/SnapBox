package com.snapbox.config.runtime;

import java.util.List;
import java.util.Objects;

/** 配置项白名单。使用包装类型，避免发布请求遗漏字段时被当成关闭或 0。 */
public record RuntimeSettings(Boolean loginEnabled, Boolean registrationEnabled, Boolean remindersEnabled,
        String reminderTemplateId, Boolean ocrEnabled, Boolean voiceEnabled, Boolean uploadsEnabled,
        Integer imageMiB, Integer voiceMiB, Integer slowMs, Integer miniappSessionDays, Integer adminSessionHours) {
    public static final int DEFAULT_MINIAPP_SESSION_DAYS = 7;
    public static final int DEFAULT_ADMIN_SESSION_HOURS = 8;

    public RuntimeSettings {
        if (java.util.Arrays.asList(loginEnabled, registrationEnabled, remindersEnabled, reminderTemplateId,
                ocrEnabled, voiceEnabled, uploadsEnabled, imageMiB, voiceMiB, slowMs).contains(null)
                || !reminderTemplateId.matches("[A-Za-z0-9_-]{0,128}")
                || imageMiB < 1 || imageMiB > 10 || voiceMiB < 1 || voiceMiB > 2 || slowMs < 0 || slowMs > 60_000
                || (miniappSessionDays != null && (miniappSessionDays < 1 || miniappSessionDays > 30))
                || (adminSessionHours != null && (adminSessionHours < 1 || adminSessionHours > 24))
                || (remindersEnabled && reminderTemplateId.isBlank())) {
            throw new IllegalArgumentException("运行设置无效或缺少必填项");
        }
    }

    // 历史版本缺少有效期时按旧默认值读取；旧页面发布时则保留当前生效值。
    public RuntimeSettings withSessionDefaults(RuntimeSettings fallback) {
        if (miniappSessionDays != null && adminSessionHours != null) return this;
        return new RuntimeSettings(loginEnabled, registrationEnabled, remindersEnabled, reminderTemplateId,
            ocrEnabled, voiceEnabled, uploadsEnabled, imageMiB, voiceMiB, slowMs,
            miniappSessionDays == null ? fallback.miniappSessionDays() : miniappSessionDays,
            adminSessionHours == null ? fallback.adminSessionHours() : adminSessionHours);
    }

    public static final List<String> FIELDS = List.of("登录", "注册", "微信通知", "提醒模板", "OCR", "语音转写",
        "上传", "图片上限", "录音上限", "慢请求阈值", "小程序登录有效期（天）", "管理台登录有效期（小时）");
    public List<Object> values() {
        return List.of(loginEnabled, registrationEnabled, remindersEnabled, reminderTemplateId, ocrEnabled,
            voiceEnabled, uploadsEnabled, imageMiB, voiceMiB, slowMs, miniappSessionDays, adminSessionHours);
    }
    public String changesFrom(RuntimeSettings previous, boolean credentialUpdated) {
        var from = previous.values(); var to = values();
        var changed = new java.util.ArrayList<String>();
        for (int i=0;i<FIELDS.size();i++) {
            if (!Objects.equals(from.get(i),to.get(i))) {
                // 模板不进审计明细；其余只记录白名单布尔值和数字。
                changed.add(i==3 ? "提醒模板已更新" : FIELDS.get(i)+"："+label(from.get(i))+" → "+label(to.get(i)));
            }
        }
        if (credentialUpdated) changed.add("微信凭据已更新");
        return String.join("；",changed);
    }
    private static String label(Object value) { return value instanceof Boolean flag ? flag ? "开启" : "关闭" : value.toString(); }
}
