package com.snapbox.integration.recognition;

import static org.junit.jupiter.api.Assertions.*;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ByteArrayResource;

class EmbeddedRecognitionRuntimeTest {
    @TempDir Path dir;

    @Test void installsAndReusesSameVersion() throws Exception {
        var bytes=bundle(List.of("tesseract/tesseract.exe", "tesseract/libstdc++-6.dll", "tesseract/tessdata/chi_sim.traineddata", "tesseract/tessdata/eng.traineddata",
            "ffmpeg/ffmpeg.exe", "whisper/whisper-cli.exe", "models/ggml-base.bin"));
        var key=digest(bytes);
        var installed=EmbeddedRecognitionRuntime.install(new ByteArrayResource(bytes),key,dir);
        assertTrue(Files.isRegularFile(installed.resolve("models/ggml-base.bin")));
        assertTrue(Files.isRegularFile(installed.resolve("tesseract/libstdc++-6.dll")));
        assertEquals(installed,EmbeddedRecognitionRuntime.install(new ByteArrayResource(new byte[0]),key,dir));
    }

    @Test void invalidDigestOrArchivePathLeavesNoUsableVersion() throws Exception {
        var invalid=bundle(List.of("../escape.exe"));
        assertThrows(IOException.class,()->EmbeddedRecognitionRuntime.install(new ByteArrayResource(invalid),digest(invalid),dir));
        var safe=bundle(List.of("models/ggml-base.bin"));
        assertThrows(IOException.class,()->EmbeddedRecognitionRuntime.install(new ByteArrayResource(safe),"0".repeat(64),dir));
        try (var files=Files.list(dir)) { assertEquals(List.of(".install.lock"),files.map(f->f.getFileName().toString()).toList()); }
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
