package com.snapbox.service.impl;

import com.snapbox.exception.ApiProblem;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.springframework.http.HttpStatus;

final class ProfileDraft {
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_SIDE = 4096;
    private static final long MAX_PIXELS = 4_194_304;
    private static final int AVATAR_SIDE = 160;

    private ProfileDraft() {}

    static String nickname(String value) {
        if (value == null) return null;
        String name = value.strip();
        if (name.codePointCount(0, name.length()) > 32
                || name.codePoints().allMatch(cp -> Character.isWhitespace(cp) || Character.isSpaceChar(cp))
                || name.codePoints().anyMatch(cp -> Character.isISOControl(cp) || (cp >= 0xd800 && cp <= 0xdfff))) {
            throw ApiProblem.invalidInput("昵称须为 1 到 32 个字符");
        }
        return name;
    }

    static byte[] avatar(InputStream file) {
        if (file == null) return null;
        try {
            byte[] source = file.readNBytes(MAX_BYTES + 1);
            if (source.length > MAX_BYTES) {
                throw new ApiProblem(HttpStatus.PAYLOAD_TOO_LARGE, 41300, "头像不能超过 2 MB");
            }
            try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(source))) {
                var readers = ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw invalidAvatar();
                var reader = readers.next();
                try {
                    // 不相信文件名和请求 MIME；先检查实际格式、尺寸，再解码。
                    String format = reader.getFormatName();
                    if (!"JPEG".equalsIgnoreCase(format) && !"PNG".equalsIgnoreCase(format)) throw invalidAvatar();
                    reader.setInput(input, true, true);
                    int width = reader.getWidth(0);
                    int height = reader.getHeight(0);
                    if (width <= 0 || height <= 0 || width > MAX_SIDE || height > MAX_SIDE
                            || (long) width * height > MAX_PIXELS) throw invalidAvatar();
                    BufferedImage image = reader.read(0);
                    if (image == null) throw invalidAvatar();
                    return thumbnail(image);
                } finally {
                    reader.dispose();
                }
            }
        } catch (IOException | IllegalArgumentException e) {
            // 不回显文件或解析异常里的内容。
            throw invalidAvatar();
        }
    }

    private static byte[] thumbnail(BufferedImage image) throws IOException {
        int side = Math.min(image.getWidth(), image.getHeight());
        int x = (image.getWidth() - side) / 2;
        int y = (image.getHeight() - side) / 2;
        var square = new BufferedImage(AVATAR_SIDE, AVATAR_SIDE, BufferedImage.TYPE_INT_RGB);
        var graphics = square.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(image, 0, 0, AVATAR_SIDE, AVATAR_SIDE, x, y, x + side, y + side, null);
        } finally {
            graphics.dispose();
        }
        // 重编码去除原文件的元数据，不把原图写入数据库或应用目录。
        var bytes = new ByteArrayOutputStream();
        try (var output = new MemoryCacheImageOutputStream(bytes)) {
            if (!ImageIO.write(square, "jpeg", output)) throw new IllegalStateException("缺少 JPEG 编码器");
        }
        if (bytes.size() > 65_535) throw invalidAvatar();
        return bytes.toByteArray();
    }

    private static ApiProblem invalidAvatar() {
        return ApiProblem.invalidInput("请选择有效的 JPG 或 PNG 头像");
    }
}
