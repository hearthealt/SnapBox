package com.snapbox.entity;

import java.time.LocalDateTime;

/** SQL 顺序与附件元数据的选择列一致。 */
public record AttachmentRow(long id, long userId, Long recordId, String uploadKey, byte[] digest,
                            String kind, String storedPath, String thumbPath, String mimeType, long sizeBytes,
                            int widthPx, int heightPx, int durationMs, String status, LocalDateTime expiresAt) {}
