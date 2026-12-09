package com.snapbox.integration.recognition;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.ZipInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/** 从 JAR 安装内置识别引擎；不访问网络，也不把可执行内容落到公开媒体目录。 */
@Component
final class EmbeddedRecognitionRuntime {
    private static final Logger log = LoggerFactory.getLogger(EmbeddedRecognitionRuntime.class);
    private static final String PLATFORM = "windows-x64";
    private static final String RESOURCE = "snapbox-recognition/" + PLATFORM + ".zip";
    private static final String READY = ".ready";
    private static final long MAX_BYTES = 1024L * 1024 * 1024;
    // Tesseract 的 Windows 发行包包含 libstdc++-6.dll。
    private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9_+./-]{1,220}");
    private static final List<String> REQUIRED = List.of("tesseract/tesseract.exe", "tesseract/tessdata/chi_sim.traineddata",
        "tesseract/tessdata/eng.traineddata", "ffmpeg/ffmpeg.exe", "whisper/whisper-cli.exe", "models/ggml-base.bin");
    private final Path directory;

    EmbeddedRecognitionRuntime(@Value("${snapbox.media-recognition.cache-directory:.snapbox-recognition}") String cache) {
        var archive = new ClassPathResource(RESOURCE);
        if (!archive.exists()) { directory = null; return; }
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT), arch = System.getProperty("os.arch", "");
        if (!os.startsWith("windows") || !("amd64".equalsIgnoreCase(arch) || "x86_64".equalsIgnoreCase(arch))) {
            log.warn("内置识别包只适用于 Windows x64，将使用外部引擎配置");
            directory = null;
            return;
        }
        try (var hash = new ClassPathResource(RESOURCE + ".sha256").getInputStream()) {
            String key = new String(hash.readNBytes(128), StandardCharsets.US_ASCII).strip();
            Path root = Path.of(cache.isBlank() ? ".snapbox-recognition" : cache.strip()).toAbsolutePath().normalize();
            directory = install(archive, key, root);
            log.info("内置识别引擎已就绪 platform={} version={}", PLATFORM, key.substring(0, 12));
        } catch (IOException | RuntimeException e) {
            throw new IllegalStateException("内置识别包无法安装；请检查 JAR 完整性、识别缓存目录权限和剩余空间", e);
        }
    }

    Path directory() { return directory; }

    static synchronized Path install(Resource archive, String hash, Path path) throws IOException {
        if (!hash.matches("[a-f0-9]{64}")) throw new IOException("内置识别包校验值无效");
        Path root = path.toAbsolutePath().normalize();
        Files.createDirectories(root);
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new IOException("识别缓存须为本机普通目录");
        Path target = root.resolve(PLATFORM + "-" + hash);
        try (var channel = FileChannel.open(root.resolve(".install.lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
             var ignored = channel.lock()) {
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
                if (ready(target, hash)) return target;
                throw new IOException("识别缓存不完整；停止使用该缓存的进程后，删除对应版本目录再启动");
            }
            Path staging = Files.createTempDirectory(root, ".unpack-");
            if (!root.equals(staging.getParent()) || !root.equals(target.getParent())) throw new IOException("识别缓存位置无效");
            try {
                unpack(archive, hash, staging);
                Files.writeString(staging.resolve(READY), hash, StandardCharsets.US_ASCII, StandardOpenOption.CREATE_NEW);
                if (!ready(staging, hash)) throw new IOException("内置识别包缺少引擎、语言包或模型");
                try { return Files.move(staging, target, StandardCopyOption.ATOMIC_MOVE); }
                catch (AtomicMoveNotSupportedException e) { return Files.move(staging, target); }
            } finally {
                if (Files.exists(staging, LinkOption.NOFOLLOW_LINKS)) {
                    try (var paths = Files.walk(staging)) {
                        for (var item : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(item);
                    }
                }
            }
        }
    }

    private static boolean ready(Path dir, String hash) throws IOException {
        Path marker = dir.resolve(READY);
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS) || !Files.isRegularFile(marker, LinkOption.NOFOLLOW_LINKS)
            || Files.size(marker) != hash.length() || !hash.equals(Files.readString(marker, StandardCharsets.US_ASCII))) return false;
        for (String required : REQUIRED) {
            Path file = dir.resolve(required);
            for (Path parent = file.getParent(); !dir.equals(parent); parent = parent.getParent()) {
                if (!Files.isDirectory(parent, LinkOption.NOFOLLOW_LINKS)) return false;
            }
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) == 0) return false;
        }
        return true;
    }

    private static void unpack(Resource archive, String expected, Path dir) throws IOException {
        var digest = sha256();
        try (var checked = new DigestInputStream(archive.getInputStream(), digest);
             var zip = new ZipInputStream(checked)) {
            byte[] buffer = new byte[64 * 1024];
            long bytes = 0;
            int count = 0;
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                String name = entry.getName();
                if (++count > 2_000 || !SAFE_NAME.matcher(name).matches()
                    || java.util.Arrays.stream(name.split("/")).anyMatch(s -> s.isEmpty() || s.equals(".") || s.equals(".."))) {
                    throw new IOException("内置识别包内容无效");
                }
                Path file = dir.resolve(name).normalize();
                if (!file.startsWith(dir) || file.equals(dir) || file.equals(dir.resolve(READY))) throw new IOException("内置识别路径无效");
                if (entry.isDirectory()) Files.createDirectories(file);
                else {
                    Files.createDirectories(file.getParent());
                    try (var out = Files.newOutputStream(file, StandardOpenOption.CREATE_NEW)) {
                        for (int n; (n = zip.read(buffer)) != -1;) {
                            if ((bytes += n) > MAX_BYTES) throw new IOException("内置识别包超过解包限制");
                            out.write(buffer, 0, n);
                        }
                    }
                }
                zip.closeEntry();
            }
            // ZipInputStream 只消费本地条目；补读中央目录的剩余字节，校验整个 JAR 资源。
            checked.transferTo(OutputStream.nullOutputStream());
        }
        if (!HexFormat.of().formatHex(digest.digest()).equals(expected)) throw new IOException("内置识别包 SHA-256 校验失败");
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
