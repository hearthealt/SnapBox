package com.snapbox.service.impl;

import static org.junit.jupiter.api.Assertions.*;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.junit.jupiter.api.Test;

class UploadMediaTest {
    @Test
    void pngReencodingPreservesColorsAlphaAndDimensions() throws Exception {
        var source = new BufferedImage(760,460,BufferedImage.TYPE_INT_ARGB);
        var g = source.createGraphics();
        try {
            g.setColor(new Color(180,50,62,137));
            g.fillRect(27,49,72,33);
            g.setColor(Color.BLACK);
            g.drawString("SnapBox 2026",10,19);
        } finally { g.dispose(); }
        var png = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(source,"png",png));
        var media = UploadMedia.read("image",null,new ByteArrayInputStream(png.toByteArray()));
        assertEquals("image/png",media.mime());
        var decoded = decode(media.full());
        assertEquals(760,decoded.getWidth());
        assertEquals(460,decoded.getHeight());
        assertArrayEquals(pixels(source),pixels(decoded));
        assertEquals(420,decode(media.thumb()).getWidth());
    }

    @Test
    void fullJpegKeepsFineTextCloserToInputThanDefaultQuality() throws Exception {
        var screenshot = new BufferedImage(760,460,BufferedImage.TYPE_INT_RGB);
        var g = screenshot.createGraphics();
        try {
            g.setColor(Color.WHITE);
            g.fillRect(0,0,760,460);
            g.setColor(new Color(48,66,85));
            for (int y=22;y<450;y+=16) g.drawString("SnapBox / 2026  15:30",5,y);
        } finally { g.dispose(); }
        byte[] original = jpeg(screenshot,0.97f);
        var reference = decode(original);
        var baseline = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(reference,"jpeg",baseline));
        var media = UploadMedia.read("image",null,new ByteArrayInputStream(original));
        var current = decode(media.full());
        assertEquals(760,current.getWidth());
        assertEquals(460,current.getHeight());
        assertTrue(colorError(reference,current)<colorError(reference,decode(baseline.toByteArray())),
            "原尺寸 JPEG 的细字像素应比默认重编码更贴近输入");
    }

    private static byte[] jpeg(BufferedImage image,float quality) throws Exception {
        var bytes = new ByteArrayOutputStream();
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var out = new MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(out);
            var params = writer.getDefaultWriteParam();
            params.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            params.setCompressionQuality(quality);
            writer.write(null,new IIOImage(image,null,null),params);
        } finally { writer.dispose(); }
        return bytes.toByteArray();
    }

    private static BufferedImage decode(byte[] bytes) throws Exception {
        return ImageIO.read(new ByteArrayInputStream(bytes));
    }

    private static int[] pixels(BufferedImage image) {
        return image.getRGB(0,0,image.getWidth(),image.getHeight(),null,0,image.getWidth());
    }

    private static long colorError(BufferedImage a,BufferedImage b) {
        int[] first=pixels(a), second=pixels(b);
        long sum=0;
        for (int i=0;i<first.length;i++) {
            for (int shift=0;shift<24;shift+=8) {
                int diff=(first[i]>>>shift&255)-(second[i]>>>shift&255);
                sum+=(long)diff*diff;
            }
        }
        return sum;
    }
}
