package com.snapbox.integration.recognition;

import static org.junit.jupiter.api.Assertions.*;
import static com.snapbox.integration.recognition.EmbeddedRecognitionRuntime.Platform.LINUX_X64;
import static com.snapbox.integration.recognition.EmbeddedRecognitionRuntime.Platform.WINDOWS_X64;
import java.awt.Color;
import java.awt.Font;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ByteArrayResource;

class EmbeddedRecognitionRuntimeTest {
    @TempDir Path dir;

    @Test void installsAndReusesSameVersion() throws Exception {
        var bytes=bundle(List.of("tesseract/tesseract.exe", "tesseract/libstdc++-6.dll", "tesseract/tessdata/chi_sim.traineddata", "tesseract/tessdata/eng.traineddata",
            "ffmpeg/ffmpeg.exe", "whisper/whisper-cli.exe", "models/ggml-base.bin"));
        var key=digest(bytes);
        var installed=EmbeddedRecognitionRuntime.install(new ByteArrayResource(bytes),key,dir,WINDOWS_X64);
        assertTrue(Files.isRegularFile(installed.resolve("models/ggml-base.bin")));
        assertTrue(Files.isRegularFile(installed.resolve("tesseract/libstdc++-6.dll")));
        assertEquals(installed,EmbeddedRecognitionRuntime.install(new ByteArrayResource(new byte[0]),key,dir,WINDOWS_X64));
    }

    @Test void invalidDigestOrArchivePathLeavesNoUsableVersion() throws Exception {
        var invalid=bundle(List.of("../escape.exe"));
        assertThrows(IOException.class,()->EmbeddedRecognitionRuntime.install(new ByteArrayResource(invalid),digest(invalid),dir,WINDOWS_X64));
        var safe=bundle(List.of("models/ggml-base.bin"));
        assertThrows(IOException.class,()->EmbeddedRecognitionRuntime.install(new ByteArrayResource(safe),"0".repeat(64),dir,WINDOWS_X64));
        try (var files=Files.list(dir)) { assertEquals(List.of(".install.lock"),files.map(f->f.getFileName().toString()).toList()); }
    }

    @Test void selectsOnlyMatchingX64Platforms() {
        assertEquals(WINDOWS_X64, EmbeddedRecognitionRuntime.Platform.detect("Windows 11", "amd64"));
        assertEquals(LINUX_X64, EmbeddedRecognitionRuntime.Platform.detect("Linux", "x86_64"));
        assertEquals(LINUX_X64, EmbeddedRecognitionRuntime.Platform.detect("Linux", "amd64"));
        assertNull(EmbeddedRecognitionRuntime.Platform.detect("Linux", "aarch64"));
        assertNull(EmbeddedRecognitionRuntime.Platform.detect("Mac OS X", "x86_64"));
        assertEquals("snapbox-recognition/linux-x64.zip", LINUX_X64.resource());
        assertEquals(List.of("tesseract/tesseract", "ffmpeg/ffmpeg", "whisper/whisper-cli"), LINUX_X64.executables());
    }

    @Test @EnabledOnOs(OS.LINUX)
    void linuxInstallsOnlyKnownProgramsAsExecutable() throws Exception {
        var bytes = bundle(List.of("tesseract/tesseract", "ffmpeg/ffmpeg", "whisper/whisper-cli",
            "tesseract/tessdata/chi_sim.traineddata", "tesseract/tessdata/eng.traineddata", "models/ggml-base.bin",
            "lib/libtesseract.so.5"));
        String key = digest(bytes);
        Path installed = EmbeddedRecognitionRuntime.install(new ByteArrayResource(bytes), key, dir, LINUX_X64);
        assertEquals("linux-x64-" + key, installed.getFileName().toString());
        for (String program : LINUX_X64.executables()) {
            assertEquals(PosixFilePermissions.fromString("rwx------"), Files.getPosixFilePermissions(installed.resolve(program)));
        }
        assertFalse(Files.isExecutable(installed.resolve("models/ggml-base.bin")));
        assertFalse(Files.isExecutable(installed.resolve("lib/libtesseract.so.5")));
        assertEquals(installed, EmbeddedRecognitionRuntime.install(new ByteArrayResource(new byte[0]), key, dir, LINUX_X64));
    }

    @Test @EnabledOnOs(OS.LINUX)
    @EnabledIfEnvironmentVariable(named = "SNAPBOX_IT_BUNDLED_VOICE_FIXTURE", matches = ".+")
    void runsEmbeddedLinuxOcrAndWhisper() throws Exception {
        var runtime = new EmbeddedRecognitionRuntime(dir.toString());
        assertNotNull(runtime.linuxLibraries(), "构建未加载 Linux 内置资源");
        var engine = new LocalMediaText(runtime, "", "", "", "", "en", 0);
        var image = new BufferedImage(850, 220, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, image.getWidth(), image.getHeight());
            graphics.setColor(Color.BLACK);
            graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 52));
            graphics.drawString("SNAPBOX OCR 2026", 52, 124);
        } finally { graphics.dispose(); }
        Path png = dir.resolve("synthetic.png");
        assertTrue(ImageIO.write(image, "png", png.toFile()));
        assertTrue(engine.read("image", png).contains("SNAPBOX OCR 2026"));
        var voice = Path.of(System.getenv("SNAPBOX_IT_BUNDLED_VOICE_FIXTURE"));
        assertTrue(engine.read("voice", voice).toLowerCase(java.util.Locale.ROOT).contains("country"));
        assertEquals(runtime.directory(), new EmbeddedRecognitionRuntime(dir.toString()).directory());
    }

    private static byte[] bundle(List<String> paths) throws IOException {
        var out=new ByteArrayOutputStream();
        try (var zip=new ZipOutputStream(out)) {
            for (String path : paths) {
                zip.putNextEntry(new ZipEntry(path)); zip.write(1); zip.closeEntry();
            }
        }
        return out.toByteArray();
    }

    private static String digest(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
