package com.snapbox.integration.recognition;

import com.github.houbb.opencc4j.util.ZhConverterUtil;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioSystem;
import javax.sound.sampled.UnsupportedAudioFileException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 只读已归属的私有附件；引擎在本机运行，不把媒体传给第三方。 */
@Component
public class LocalMediaText {
    private static final int MAX_OUTPUT = 128 * 1024;
    private static final int MAX_TEXT_POINTS = 4_000;
    private static final Set<String> LANGUAGES = Set.of("zh", "en", "auto");
    private final Path tesseract;
    private final Path ffmpeg;
    private final Path whisper;
    private final Path model;
    private final String language;
    private final int whisperThreads;
    private final Path bundledLinuxLibraries;

    @org.springframework.beans.factory.annotation.Autowired
    LocalMediaText(EmbeddedRecognitionRuntime bundled,
                   @Value("${snapbox.media-recognition.ocr-executable:}") String ocr,
                   @Value("${snapbox.media-recognition.ffmpeg-executable:}") String ffmpeg,
                   @Value("${snapbox.media-recognition.whisper-executable:}") String whisper,
                   @Value("${snapbox.media-recognition.whisper-model:}") String model,
                   @Value("${snapbox.media-recognition.whisper-language:zh}") String language,
                   @Value("${snapbox.media-recognition.whisper-threads:0}") int threads) {
        this(choose(ocr, bundled.executable("tesseract/tesseract", "recognition-runtime/windows-x64/tesseract/tesseract.exe")),
             choose(ffmpeg, bundled.executable("ffmpeg/ffmpeg", "")),
             choose(whisper, bundled.executable("whisper/whisper-cli", "")),
             choose(model, bundled.directory() == null ? "" : bundled.directory().resolve("models/ggml-base.bin").toString()),
             language, threads, bundled.linuxLibraries());
    }

    private static String choose(String configured, String fallback) { return configured.isBlank() ? fallback : configured; }

    LocalMediaText(String ocr, String ffmpeg, String whisper, String model, String language) {
        this(ocr, ffmpeg, whisper, model, language, 0, null);
    }

    private LocalMediaText(String ocr, String ffmpeg, String whisper, String model, String language, int threads, Path bundledLinuxLibraries) {
        Path workingDirectory = Path.of("").toAbsolutePath();
        this.bundledLinuxLibraries = bundledLinuxLibraries;
        this.tesseract = configuredPath(ocr, workingDirectory);
        this.ffmpeg = configuredPath(ffmpeg, workingDirectory);
        this.whisper = configuredPath(whisper, workingDirectory);
        this.model = configuredPath(model, workingDirectory);
        if (!LANGUAGES.contains(language)) throw new IllegalArgumentException("语音识别语言须为 zh、en 或 auto");
        this.language = language;
        this.whisperThreads = voiceThreads(threads, Runtime.getRuntime().availableProcessors());
    }

    static int voiceThreads(int configured, int available) {
        if (configured < 0 || configured > 8) throw new IllegalArgumentException("语音线程数须为 0（自动）或 1 到 8");
        // 单核不超配。多核自动最多用四线程，给接口和数据库留出余量。
        return configured > 0 ? Math.min(configured,available) : available >= 4 ? Math.min(4,available-1) : Math.min(2,available);
    }

    public boolean available(String kind) {
        return switch (kind) {
            case "image" -> executable(tesseract);
            case "voice" -> executable(ffmpeg) && executable(whisper) && model != null && Files.isRegularFile(model) && Files.isReadable(model);
            default -> false;
        };
    }

    public String read(String kind, Path input) throws Exception {
        if (!available(kind)) throw new IOException("本机识别引擎未配置");
        if ("image".equals(kind)) {
            // 上传会去除原始 DPI；给 OCR 固定参考分辨率，避免小字截图被页面布局误判漏行。
            var args = new ArrayList<>(List.of(tesseract.toString(), input.toString(), "stdout", "-l", "chi_sim+eng",
                "--psm", "3", "--dpi", "300"));
            // 便携版优先用随同 tesseract.exe 放置的语言包，不依赖另一台电脑的 TESSDATA_PREFIX。
            Path tessdata = tesseract.resolveSibling("tessdata");
            if (Files.isDirectory(tessdata)) args.addAll(List.of("--tessdata-dir", tessdata.toString()));
            return normalize(command("ocr", args, Duration.ofSeconds(30), true));
        }
        // 录音原件仍保存在原路径。WAV 和识别输出只在这次处理期间存在。
        Path working = Files.createTempDirectory("snapbox-voice-");
        Path wave = working.resolve("decoded.wav"), output = working.resolve("result.txt");
        try {
            command("decode", List.of(ffmpeg.toString(), "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                "-protocol_whitelist", "file", "-f", "mp3", "-i", input.toString(), "-map", "0:a:0", "-map_metadata", "-1",
                "-t", "60", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", wave.toString()),
                Duration.ofSeconds(25), false);
            if (isSilentPcm(wave)) return "";
            command("whisper", List.of(whisper.toString(), "-m", model.toString(), "-f", wave.toString(), "-l", language,
                "-ng", "-t", Integer.toString(whisperThreads), "-nt", "-otxt", "-of", working.resolve("result").toString()),
                Duration.ofSeconds(150), false);
            try (var stream = Files.newInputStream(output)) { return normalizeTranscription(bounded(stream), language); }
        } finally {
            // 清理失败也不能阻止状态收敛；不记录可能含敏感信息的路径或内容。
            deleteTemporary(output);
            deleteTemporary(wave);
            deleteTemporary(working);
        }
    }

    static boolean isSilentPcm(Path wav) throws IOException {
        try (var input = AudioSystem.getAudioInputStream(wav.toFile())) {
            var format = input.getFormat();
            if (!AudioFormat.Encoding.PCM_SIGNED.equals(format.getEncoding()) || format.getSampleSizeInBits() != 16
                    || format.getChannels() != 1 || format.isBigEndian()) return false;
            // 只跳过解码后近乎数字静音的录音；不以主观音量截掉轻声，也不改变录音原件。
            byte[] block = new byte[8192];
            for (int n; (n = input.read(block)) > 0;) {
                for (int i = 0; i + 1 < n; i += 2) {
                    int sample = (short) ((block[i] & 255) | (block[i + 1] << 8));
                    if (Math.abs(sample) > 2) return false;
                }
            }
            return true;
        } catch (UnsupportedAudioFileException invalid) {
            return false; // 未识别的布局仍交给 Whisper，不当作静音。
        }
    }

    static Path configuredPath(String value, Path workingDirectory) {
        if (value.isBlank()) return null;
        Path path = Path.of(value.strip());
        if (path.isAbsolute()) return path.normalize();
        // 从仓库根目录或后端目录启动时，相对路径都统一以 snapbox-server 为基准。
        Path current = workingDirectory.toAbsolutePath().normalize();
        Path module = current.resolve("snapbox-server");
        Path backend = Files.isRegularFile(module.resolve("pom.xml")) ? module : current;
        return backend.resolve(path).normalize();
    }

    private static boolean executable(Path path) {
        return path != null && Files.isRegularFile(path) && Files.isExecutable(path);
    }

    private static void deleteTemporary(Path path) {
        try { Files.deleteIfExists(path); } catch (IOException ignored) { /* 交给系统临时目录保洁。 */ }
    }

    static String normalize(String raw) {
        return normalize(raw, false);
    }

    static String normalizeTranscription(String raw, String language) {
        // Whisper 的 zh 不限定字形，只对中文模式的语音派生文本繁转简，OCR 保留原字形。
        return normalize(raw, "zh".equals(language));
    }

    private static String normalize(String raw, boolean simplify) {
        // Tesseract 中英混排时可能在每个汉字间加空格，去除后才能用连续中文关键词搜索。
        String clean = raw.replace("\r\n", "\n").replace('\r','\n').replace("\uFEFF", "")
            .replaceAll("[\\p{Cc}&&[^\\n\\t]]", "").replaceAll("(?<=\\p{IsHan}) (?=\\p{IsHan})", "").strip();
        if (simplify && !clean.isEmpty()) clean = ZhConverterUtil.toSimple(clean);
        return clean.codePointCount(0, clean.length()) > MAX_TEXT_POINTS
            ? clean.substring(0, clean.offsetByCodePoints(0, MAX_TEXT_POINTS)).stripTrailing() : clean;
    }

    public static final class EngineFailure extends IOException {
        private final String reason;
        EngineFailure(String reason) { super(reason); this.reason = reason; }
        public String reason() { return reason; }
    }

    private static String bounded(java.io.InputStream stream) throws IOException {
        byte[] result = stream.readNBytes(MAX_OUTPUT + 1);
        if (result.length > MAX_OUTPUT) throw new IOException("识别输出超限");
        return new String(result, StandardCharsets.UTF_8);
    }

    private String command(String step, List<String> args, Duration timeout, boolean capture) throws Exception {
        var builder = new ProcessBuilder(args).redirectError(ProcessBuilder.Redirect.DISCARD);
        if (!capture) builder.redirectOutput(ProcessBuilder.Redirect.DISCARD);
        // 仅保留运行库、临时目录和语言环境，不把服务凭据交给识别子进程。
        var permitted = Set.of("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "TESSDATA_PREFIX");
        builder.environment().keySet().removeIf(key -> !permitted.contains(key.toUpperCase(java.util.Locale.ROOT)));
        // 只有当前 Linux 内置引擎使用随包库；手动配置的系统引擎不受影响。
        if (bundledLinuxLibraries != null && Path.of(args.getFirst()).startsWith(bundledLinuxLibraries.getParent())) {
            builder.environment().put("LD_LIBRARY_PATH", bundledLinuxLibraries.toString());
        }
        builder.environment().put("OMP_THREAD_LIMIT", "2");
        Process process;
        try { process = builder.start(); }
        catch (IOException e) { throw new EngineFailure(step + "_start"); }
        try {
            process.getOutputStream().close();
            var output = new FutureTask<>(() -> {
                try (var stream = process.getInputStream()) { return bounded(stream); }
            });
            if (capture) Thread.ofVirtual().start(output);
            if (!process.waitFor(timeout.toSeconds(), TimeUnit.SECONDS)) throw new EngineFailure(step + "_timeout");
            if (process.exitValue() != 0) throw new EngineFailure(step + "_exit");
            return capture ? output.get(3, TimeUnit.SECONDS) : "";
        } finally {
            if (process.isAlive()) {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
                process.waitFor(2, TimeUnit.SECONDS);
            }
        }
    }
}
