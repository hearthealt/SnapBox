package com.snapbox.service;

import com.snapbox.security.AuthScope;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

public interface BackupService {
    long MAX_BYTES = 768L * 1024 * 1024;
    /** 先在服务端生成完整归档，再传输；不把数据库事务留给客户端下载速度。 */
    void exportZip(AuthScope scope, Download download) throws IOException;
    Restored restoreZip(AuthScope scope, InputStream input) throws IOException;

    @FunctionalInterface
    interface Download { OutputStream open(long bytes) throws IOException; }
    record Restored(int records, int attachments, int tagsAdded, boolean duplicate) {}
}
