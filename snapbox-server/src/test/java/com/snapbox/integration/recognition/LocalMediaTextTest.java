package com.snapbox.integration.recognition;

import static org.junit.jupiter.api.Assertions.*;

import java.awt.Color;
import java.awt.Font;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;

class LocalMediaTextTest {
    @TempDir Path work;

    @Test
    void normalizesHanSpacesAndCapsCodePointsWithoutCuttingUnicode() {
        assertEquals("图片识别\nSnapBox OCR", LocalMediaText.normalize("\uFEFF图 片 识 别\r\nSnapBox OCR\r\n\u0000"));
        assertEquals("字" + "😀".repeat(3_999), LocalMediaText.normalize("字" + "😀".repeat(4_000)));
    }

    @Test
    void convertsChineseTranscriptionToSimplifiedBeforeSaving() {
        assertEquals("今天干什么?", LocalMediaText.normalizeTranscription("\uFEFF今 天 幹 什 麼?\r\n", "zh"));
        assertEquals("发展、头发、SnapBox 2026。", LocalMediaText.normalizeTranscription("發展、頭髮、SnapBox 2026。", "zh"));
        assertEquals("", LocalMediaText.normalizeTranscription(" \r\n", "zh"));
    }

    @Test
    void leavesOcrAndOtherLanguageScriptsUnchanged() {
        String original = "原圖文字：今天幹什麼？";
        assertEquals(original, LocalMediaText.normalize(original));
        assertEquals(original, LocalMediaText.normalizeTranscription(original, "auto"));
        assertEquals("SnapBox 2026.", LocalMediaText.normalizeTranscription("SnapBox 2026.", "en"));
    }

    @Test
    void unconfiguredEnginesStayDisabled() {
        var engine = new LocalMediaText("", "", "", "", "zh");
        assertFalse(engine.available("image"));
        assertFalse(engine.available("voice"));
    }

    @Test
    void resolvesPortablePathsFromRepositoryOrBackendDirectory() throws Exception {
        Path project = Files.createDirectory(work.resolve("另一台电脑的目录"));
        Path backend = Files.createDirectory(project.resolve("snapbox-server"));
        Files.createFile(backend.resolve("pom.xml"));
        String relative = "recognition-runtime/models/ggml-base.bin";
        assertEquals(backend.resolve(relative), LocalMediaText.configuredPath(relative, project));
        assertEquals(backend.resolve(relative), LocalMediaText.configuredPath(relative, backend));
    }

    @Test
    void supportsPathsInStandaloneDirectoryAndAbsoluteOverrides() {
        String relative = "recognition-runtime/models/ggml-base.bin";
        assertEquals(work.resolve(relative), LocalMediaText.configuredPath(relative, work));
        Path external = work.resolve("outside/model.bin");
        assertEquals(external, LocalMediaText.configuredPath(external.toString(), work.resolve("other")));
        assertNull(LocalMediaText.configuredPath(" ", work));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "SNAPBOX_IT_OCR_EXECUTABLE", matches = ".+")
    void runsRealOcrOnGeneratedImage() throws Exception {
        var engine = new LocalMediaText(System.getenv("SNAPBOX_IT_OCR_EXECUTABLE"), "", "", "", "zh");
        var fixture = work.resolve("synthetic.png");
        var image = new BufferedImage(1000, 330, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, image.getWidth(), image.getHeight());
            graphics.setColor(Color.BLACK);
            graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 56));
            graphics.drawString("SNAPBOX OCR 2026", 52, 118);
            graphics.drawString("LOCAL IMAGE TEST", 52, 236);
        } finally { graphics.dispose(); }
        assertTrue(ImageIO.write(image, "png", fixture.toFile()));
        assertTrue(engine.available("image"));
        assertTrue(engine.read("image", fixture).contains("SNAPBOX OCR 2026"));
    }

    // 传入明确授权的合成/公开短音频与其中的预期关键词，不读取业务媒体。
    @Test
    @EnabledIfEnvironmentVariable(named = "SNAPBOX_IT_VOICE_FIXTURE", matches = ".+")
    void transcribesRealMp3WithTheConfiguredModel() throws Exception {
        var engine = new LocalMediaText("", required("SNAPBOX_FFMPEG_EXECUTABLE"), required("SNAPBOX_WHISPER_EXECUTABLE"),
            required("SNAPBOX_WHISPER_MODEL"), System.getenv().getOrDefault("SNAPBOX_WHISPER_LANGUAGE", "zh"));
        assertTrue(engine.available("voice"));
        assertTrue(engine.read("voice", Path.of(required("SNAPBOX_IT_VOICE_FIXTURE")).toAbsolutePath())
            .contains(required("SNAPBOX_IT_VOICE_EXPECTED")), "真实语音未命中测试关键词");
    }

    private static String required(String name) {
        String value = System.getenv(name);
        assertTrue(value != null && !value.isBlank(), "缺少环境变量 " + name);
        return value;
    }
}
