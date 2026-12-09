package com.snapbox.integration.recognition;

import static org.junit.jupiter.api.Assertions.*;

import java.awt.Color;
import java.awt.Font;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.ImageIO;
import javax.sound.sampled.AudioFileFormat;
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import org.junit.jupiter.api.Assumptions;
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
    void skipsOnlyNearDigitalSilenceAndKeepsQuietSamples() throws Exception {
        var wav = work.resolve("silence.wav");
        var format = new AudioFormat(16_000,16,1,true,false);
        var samples = new byte[20_000];
        // -2 是接近数字零的量化残留。
        samples[15002]=(byte)0xfe;
        samples[15003]=(byte)0xff;
        writeWav(wav,format,samples);
        assertTrue(LocalMediaText.isSilentPcm(wav));
        samples[19002]=3;
        writeWav(wav,format,samples);
        assertFalse(LocalMediaText.isSilentPcm(wav),"即使音量非常小也不能当成数字静音");
    }

    private static void writeWav(Path target,AudioFormat format,byte[] samples) throws Exception {
        try (var stream=new AudioInputStream(new ByteArrayInputStream(samples),format,samples.length/2)) {
            AudioSystem.write(stream,AudioFileFormat.Type.WAVE,target.toFile());
        }
    }

    @Test
    void sizesVoiceThreadsToAvailableCpu() {
        assertEquals(1, LocalMediaText.voiceThreads(0, 1));
        assertEquals(2, LocalMediaText.voiceThreads(0, 2));
        assertEquals(3, LocalMediaText.voiceThreads(0, 4));
        assertEquals(4, LocalMediaText.voiceThreads(0, 16));
        assertEquals(2, LocalMediaText.voiceThreads(2, 16));
        assertEquals(4, LocalMediaText.voiceThreads(8, 4));
        assertThrows(IllegalArgumentException.class, () -> LocalMediaText.voiceThreads(9, 8));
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

    @Test
    @EnabledIfEnvironmentVariable(named = "SNAPBOX_IT_OCR_EXECUTABLE", matches = ".+")
    void readsScatteredSmallChineseTextOnAScreenshot() throws Exception {
        var engine = new LocalMediaText(System.getenv("SNAPBOX_IT_OCR_EXECUTABLE"), "", "", "", "zh");
        String message="下午三点开会";
        var font = new Font("Microsoft YaHei",Font.PLAIN,25);
        if (font.canDisplayUpTo(message)!=-1) font=new Font("Noto Sans CJK SC",Font.PLAIN,25);
        Assumptions.assumeTrue(font.canDisplayUpTo(message)==-1,"环境没有用来生成合成截图的中文字体");
        var fixture = work.resolve("small-screenshot.png");
        var image = new BufferedImage(1242,2180,BufferedImage.TYPE_INT_RGB);
        var g=image.createGraphics();
        try {
            g.setColor(new Color(248,249,250));
            g.fillRect(0,0,image.getWidth(),image.getHeight());
            g.setColor(new Color(61,67,72));
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING,RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            g.setFont(font);
            g.drawString("会议记录",58,87);
            g.drawString(message,830,864);
            g.setFont(new Font(Font.SANS_SERIF,Font.PLAIN,22));
            g.drawString("SNAPBOX 2026",168,1397);
        } finally { g.dispose(); }
        assertTrue(ImageIO.write(image,"png",fixture.toFile()));
        var text=engine.read("image",fixture);
        assertTrue(text.contains(message) && text.contains("会议记录") && text.contains("SNAPBOX 2026"));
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
