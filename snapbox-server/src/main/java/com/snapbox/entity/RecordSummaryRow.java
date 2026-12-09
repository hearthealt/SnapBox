package com.snapbox.entity;

import java.time.LocalDateTime;

public record RecordSummaryRow(long id, String title, int contentType, int status, boolean favorite,
                               String excerpt, int version, LocalDateTime createdAt, int attachmentCount,
                               Long coverId, LocalDateTime remindAt, String reminderRepeat, String reminderZone) {}
