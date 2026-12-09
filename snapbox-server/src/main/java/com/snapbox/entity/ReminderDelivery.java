package com.snapbox.entity;

import java.time.LocalDateTime;

/** 日程版本只在重新设置提醒时变化，不受普通编辑、收藏影响。 */
public record ReminderDelivery(long recordId, long userId, int scheduleVersion, LocalDateTime remindAt,
                               String templateId, String targetState) {
    public enum Status { PENDING, SENDING, SENT, FAILED, UNKNOWN, EXPIRED }
}
