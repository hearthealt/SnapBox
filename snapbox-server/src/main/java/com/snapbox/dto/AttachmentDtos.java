package com.snapbox.dto;

import java.time.Instant;

public final class AttachmentDtos {
    private AttachmentDtos() {}
    public record Item(String id, String kind, String mimeType, long sizeBytes, int width, int height,
                       int durationMs, String path, String thumbnailPath) {}
    public record Staged(String id, String status, Instant expiresAt) {}
}
