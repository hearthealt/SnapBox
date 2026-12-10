package com.snapbox.storage;

import com.snapbox.exception.ApiProblem;
import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 私有文件根目录，不作为静态资源暴露。所有相对路径由服务端生成。 */
@Component
public class LocalMediaStorage {
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("uuuu/MM/dd").withZone(ZoneId.of("Asia/Shanghai"));
    private static final Pattern KEY = Pattern.compile("(?:avatars|images|thumbs|audio)/[0-9]{4}/[0-9]{2}/[0-9]{2}/[a-f0-9-]{36}\\.(?:jpg|png|mp3)");
    private final Path root;

    public LocalMediaStorage(@Value("${snapbox.media.directory:}") String configured) {
        Path cwd = Path.of("").toAbsolutePath();
        // 从仓库根目录或 IDEA 的后端模块根目录启动，都得到同一个默认目录。
        Path module = Files.isDirectory(cwd.resolve("snapbox-server")) ? cwd.resolve("snapbox-server") : cwd;
        root = module.resolve(configured.isBlank() ? "media-data" : configured).normalize();
    }

    public record Disk(long total,long usable) {}

    /** 只提供卷容量，不暴露媒体根路径；未上传时检查最近的实际父目录。 */
    public Disk disk() {
        for (Path path=root;path!=null;path=path.getParent()) {
            if (!Files.exists(path,LinkOption.NOFOLLOW_LINKS)) continue;
            if (!Files.isDirectory(path,LinkOption.NOFOLLOW_LINKS)) return null;
            try {
                var store=Files.getFileStore(path);
                return new Disk(store.getTotalSpace(),store.getUsableSpace());
            } catch (IOException | SecurityException e) { return null; }
        }
        return null;
    }

    public String key(String category, String extension, Instant now) {
        String key = category + "/" + DATE.format(now) + "/" + UUID.randomUUID() + "." + extension;
        checkedKey(key);
        return key;
    }

    public void write(String key, byte[] bytes) throws IOException {
        Path target = checkedKey(key);
        Files.createDirectories(root);
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new IOException("媒体根目录不是普通目录");
        Path cursor = root;
        for (Path part : root.relativize(target.getParent())) {
            cursor = cursor.resolve(part);
            if (!Files.exists(cursor, LinkOption.NOFOLLOW_LINKS)) {
                try { Files.createDirectory(cursor); }
                catch (java.nio.file.FileAlreadyExistsException ignored) { /* 并发创建了同一天目录。 */ }
            }
            if (!Files.isDirectory(cursor, LinkOption.NOFOLLOW_LINKS)) throw new IOException("媒体路径不是普通目录");
        }
        Path temporary = Files.createTempFile(target.getParent(), ".upload-", ".tmp");
        try {
            Files.write(temporary, bytes);
            try { Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
            catch (AtomicMoveNotSupportedException e) { Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING); }
        } finally { Files.deleteIfExists(temporary); }
    }

    public Path read(String key) {
        Path target = checkedKey(key);
        if (!safeParents(target) || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) throw ApiProblem.notFound();
        return target;
    }

    public void delete(String key) throws IOException {
        if (key == null) return;
        Path target = checkedKey(key);
        if (!safeParents(target)) {
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) throw new IOException("媒体目录结构已变化");
            return;
        }
        Files.deleteIfExists(target);
    }

    private boolean safeParents(Path file) {
        Path cursor = root;
        if (!Files.isDirectory(cursor, LinkOption.NOFOLLOW_LINKS)) return false;
        for (Path part : root.relativize(file.getParent())) {
            cursor = cursor.resolve(part);
            if (!Files.isDirectory(cursor, LinkOption.NOFOLLOW_LINKS)) return false;
        }
        return true;
    }

    private Path checkedKey(String key) {
        if (key == null || !KEY.matcher(key).matches()) throw ApiProblem.notFound();
        return root.resolve(key);
    }
}
