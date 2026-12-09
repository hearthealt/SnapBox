package com.snapbox.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;

public final class AttachmentDtos {
    private AttachmentDtos() {}
    public record Item(String id, String kind, String mimeType, long sizeBytes, int width, int height,
                       int durationMs, String path, String thumbnailPath) {}
    public record Staged(String id, String status, Instant expiresAt,
                         @JsonInclude(JsonInclude.Include.NON_NULL) List<RecordDtos.Duplicate> duplicateMatches) {
        public Staged(String id, String status, Instant expiresAt) { this(id, status, expiresAt, null); }
    }
}
