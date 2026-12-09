package com.snapbox.entity;

import java.time.LocalDateTime;

/** 附件的派生文本，不覆盖记录正文。 */
public record AttachmentText(long id, String kind, String status, String text) {
    public record Task(long id, String kind, String storedPath, LocalDateTime queuedAt) {}
}
