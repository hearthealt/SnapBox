package com.snapbox.service.impl;

import com.snapbox.exception.ApiProblem;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.springframework.http.HttpStatus;

/** 先按实际文件头和尺寸校验，再解码、重编码，去除原图的 EXIF 等私人元数据。 */
record UploadMedia(String extension, String mime, byte[] full, byte[] thumb, int width, int height, int duration, byte[] digest) {
    static UploadMedia read(String kind, Integer duration, InputStream file) {
        // 恢复历史备份仍按固定硬上限验证，不受新上传开关和临时限额影响。
        return read(kind,duration,file,10,2);
    }

    static UploadMedia read(String kind, Integer duration, InputStream file, int imageMiB, int voiceMiB) {
        if (!"image".equals(kind) && !"voice".equals(kind)) throw ApiProblem.badRequest("不支持该附件类型");
        int limit = ("voice".equals(kind) ? voiceMiB : imageMiB) * 1024 * 1024;
        try {
            byte[] bytes = file.readNBytes(limit + 1);
            if (bytes.length > limit) throw new ApiProblem(HttpStatus.PAYLOAD_TOO_LARGE,41300,"文件大小超出限制");
            if ("voice".equals(kind)) {
                if (duration == null || duration < 300 || duration > 60_000 || !hasMp3Frame(bytes)) {
                    throw ApiProblem.invalidInput("请重新录制有效的 MP3 语音");
                }
                return new UploadMedia("mp3", "audio/mpeg", bytes, null, 0, 0, duration, hash(bytes, duration));
            }
            if (duration != null) throw ApiProblem.badRequest("图片不接收录音时长");
            try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
                var readers = ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw invalidImage();
                var reader = readers.next();
                try {
                    String format = reader.getFormatName();
                    boolean png = "png".equalsIgnoreCase(format);
                    if (!png && !"jpeg".equalsIgnoreCase(format)) throw invalidImage();
                    reader.setInput(input, true, true);
                    int w = reader.getWidth(0), h = reader.getHeight(0);
                    if (w < 1 || h < 1 || w > 8192 || h > 8192 || (long) w*h > 16_777_216) throw invalidImage();
                    BufferedImage image = reader.read(0);
                    if (image == null) throw invalidImage();
                    if (!png) image = orient(image, jpegOrientation(bytes));
                    w=image.getWidth(); h=image.getHeight();
                    String outputFormat = png ? "png" : "jpeg";
                    BufferedImage full = png ? image : rgb(image, w, h);
                    // PNG 仍是无损，只降低压缩计算量；完整 JPEG 提高质量，防止截图小字和细线变糊。
                    byte[] clean = encode(full, outputFormat, png ? 0.70f : 0.93f);
                    // 大图优先保留既有大小限制和兼容性，而不是降分辨率或返回超限文件。
                    if (clean.length > limit) clean = encode(full, outputFormat, -1f);
                    if (clean.length > limit) throw new ApiProblem(HttpStatus.PAYLOAD_TOO_LARGE,41300,"图片处理后超过 " + imageMiB + " MiB，请压缩后再试");
                    double scale = Math.min(1, 420.0 / Math.max(w, h));
                    byte[] thumb = encode(rgb(image, Math.max(1, (int)(w*scale)), Math.max(1, (int)(h*scale))), "jpeg", -1f);
                    return new UploadMedia(png ? "png" : "jpg", png ? "image/png" : "image/jpeg", clean, thumb, w, h, 0, hash(bytes, 0));
                } finally { reader.dispose(); }
            }
        } catch (IOException | IllegalArgumentException e) { throw invalidImage(); }
    }

    private static ApiProblem invalidImage() { return ApiProblem.invalidInput("请选择有效且不超过 1600 万像素的 JPG 或 PNG 图片"); }

    private static BufferedImage rgb(BufferedImage source, int w, int h) {
        if (source.getType() == BufferedImage.TYPE_INT_RGB && source.getWidth()==w && source.getHeight()==h) return source;
        var target = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        var g = target.createGraphics();
        try {
            g.setColor(Color.WHITE); g.fillRect(0,0,w,h);
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.drawImage(source,0,0,w,h,null);
        } finally { g.dispose(); }
        return target;
    }

    private static byte[] encode(BufferedImage image, String format, float quality) throws IOException {
        var bytes = new ByteArrayOutputStream();
        var writers = ImageIO.getImageWritersByFormatName(format);
        if (!writers.hasNext()) throw new IOException("图片编码不可用");
        var writer = writers.next();
        try (var output = new MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(output);
            var params = writer.getDefaultWriteParam();
            if (quality >= 0) {
                params.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                params.setCompressionQuality(quality);
            }
            // 不传原始元数据，避免把位置、设备或应用信息写回。
            writer.write(null, new IIOImage(image, null, null), params);
        } finally { writer.dispose(); }
        return bytes.toByteArray();
    }

    // 仅从受限的 JPEG 头读取旋转方向，不保留或返回 EXIF 里的其他信息。
    private static int jpegOrientation(byte[] src) {
        for (int p=2; p+4<=src.length && p<65536 && (src[p]&255)==255;) {
            int marker=src[p+1]&255, n=((src[p+2]&255)<<8)|(src[p+3]&255), end=p+2+n;
            if (marker==218 || marker==217 || n<2 || end>src.length) break;
            int t=p+10;
            if (marker==225 && t+8<=end && src[p+4]=='E' && src[p+5]=='x' && src[p+6]=='i' && src[p+7]=='f'
                    && src[p+8]==0 && src[p+9]==0) {
                var b=java.nio.ByteBuffer.wrap(src);
                short order=b.getShort(t);
                if (order!=0x4949 && order!=0x4d4d) return 1;
                if (order==0x4949) b.order(java.nio.ByteOrder.LITTLE_ENDIAN);
                if (b.getShort(t+2)!=42) return 1;
                int offset=b.getInt(t+4);
                if (offset<8 || offset>end-t-2) return 1;
                int count=Short.toUnsignedInt(b.getShort(t+offset));
                for (int i=t+offset+2,j=0;j<count && i+12<=end;i+=12,j++) {
                    if (b.getShort(i)==0x112 && b.getShort(i+2)==3 && b.getInt(i+4)==1) return b.getShort(i+8);
                }
            }
            p=end;
        }
        return 1;
    }

    private static BufferedImage orient(BufferedImage image, int orientation) {
        if (orientation<2 || orientation>8) return image;
        int w=image.getWidth(), h=image.getHeight();
        var out = new BufferedImage(orientation>=5?h:w,orientation>=5?w:h,BufferedImage.TYPE_INT_RGB);
        var affine = switch(orientation) {
            case 2 -> new java.awt.geom.AffineTransform(-1,0,0,1,w,0);
            case 3 -> new java.awt.geom.AffineTransform(-1,0,0,-1,w,h);
            case 4 -> new java.awt.geom.AffineTransform(1,0,0,-1,0,h);
            case 5 -> new java.awt.geom.AffineTransform(0,1,1,0,0,0);
            case 6 -> new java.awt.geom.AffineTransform(0,1,-1,0,h,0);
            case 7 -> new java.awt.geom.AffineTransform(0,-1,-1,0,h,w);
            default -> new java.awt.geom.AffineTransform(0,-1,1,0,0,w);
        };
        var g=out.createGraphics();
        try { g.drawImage(image,affine,null); } finally { g.dispose(); }
        return out;
    }

    // 识别微信录音的 MPEG Layer III 帧；ID3 则先跳过有界标签再检查帧头。
    private static boolean hasMp3Frame(byte[] src) {
        int p = 0;
        if (src.length > 10 && src[0]=='I' && src[1]=='D' && src[2]=='3') {
            p = 10 + ((src[6]&127)<<21) + ((src[7]&127)<<14) + ((src[8]&127)<<7) + (src[9]&127);
        }
        return p + 24 <= src.length && (src[p]&255)==255 && (src[p+1]&0xe6)==0xe2
            && (src[p+2]&0xf0)!=0 && (src[p+2]&0xf0)!=0xf0 && (src[p+2]&12)!=12;
    }

    private static byte[] hash(byte[] bytes, int duration) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            digest.update(java.nio.ByteBuffer.allocate(4).putInt(duration).array());
            return digest.digest(bytes);
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
