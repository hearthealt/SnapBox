package com.snapbox.service;

import com.snapbox.dto.AttachmentDtos;
import com.snapbox.security.AuthScope;
import java.io.InputStream;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.List;

public interface AttachmentService {
    AttachmentDtos.Staged upload(AuthScope account, String key, String kind, Integer duration, InputStream file);
    void cancel(AuthScope account, long id);
    List<AttachmentDtos.Item> forRecord(long owner, long record);
    void bind(long owner, long record, List<Long> ids, LocalDateTime now);
    void retireRecord(long owner, long record);
    FilePart content(AuthScope account, long id, String variant);
    record FilePart(Path file, String mimeType) {}
}
