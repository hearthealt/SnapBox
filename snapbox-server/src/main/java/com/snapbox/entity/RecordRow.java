package com.snapbox.entity;

import java.time.LocalDateTime;

public record RecordRow(long id, String title, String content, String note, int contentType, int status,
                        boolean favorite, int version, String zoneId, LocalDateTime createdAt, LocalDateTime updatedAt,
                        int sourceType, String recognized, String overrideJson, LocalDateTime remindAt,
                        LocalDateTime deletedAt, LocalDateTime purgeAfter, LocalDateTime purgeRequestedAt,
                        String reminderRepeat, String reminderZone) {}
