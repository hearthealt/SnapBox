package com.snapbox;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import javax.imageio.ImageIO;

/** 从 TCP 连接验证真实 Tomcat、序列化、文件传输及 MySQL，不把本地样本当成线上性能承诺。 */
final class ApiHttpSmoke {
    private static final String API = "/api/v1";
    private static final String RECORDS = API + "/records";
    private static final String RECORD = RECORDS + "/{id}";
    private static final String PROFILE = API + "/user/profile";
    private static final String TAGS = API + "/tags";
    private static final String ATTACHMENTS = API + "/attachments";
    private final String origin;
    private final ObjectMapper json;
    private final Map<String, List<Double>> elapsed = new TreeMap<>();
    private final Map<String, List<Double>> warmReads = new HashMap<>();
    private HttpClient client;
    private String token;
    private boolean samplingReads;

    ApiHttpSmoke(int port, ObjectMapper json) {
        this.origin = "http://127.0.0.1:" + port;
        this.json = json;
    }

    void verify() throws Exception {
        try (var http = HttpClient.newBuilder().proxy(ProxySelector.of(null)).version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(4)).build()) {
            client = http;
            var health = at("/healthz");
            assertEquals("UP", json.readTree(raw(health).body()).required("status").textValue());
            send("GET", at(RECORDS), 401, Map.of(), BodyPublishers.noBody());

            var fresh = login("http-owner");
            assertFalse(fresh.required("profileComplete").booleanValue());
            assertFalse(fresh.required("user").has("avatarPath"));
            String userId = id(fresh.required("user")), firstToken = token;
            assertEquals(userId, id(get(at(PROFILE))));
            post(at(PROFILE), Map.of("nickname", "联调用户"));
            byte[] png = testImage();
            assertEquals(PROFILE + "/avatar", multipart(at(PROFILE), "avatar", "avatar.png", "image/png", png, Map.of())
                .required("avatarPath").textValue());
            var returning = login("http-owner");
            assertTrue(returning.required("profileComplete").booleanValue());
            assertEquals(userId, id(returning.required("user")));
            assertEquals(get(at(PROFILE)), returning.required("user"));
            var avatar = at(PROFILE + "/avatar");
            assertEquals("image/jpeg", raw(avatar).headers().firstValue("Content-Type").orElseThrow());

            String tag = id(post(at(TAGS), Map.of("name", "联调标签")));
            var tagRoute = at(TAGS + "/{id}", tag);
            assertEquals("改名标签", write("PUT", tagRoute, 200, Map.of("name", "改名标签"), Map.of()).required("name").textValue());
            assertEquals(tag, id(get(at(TAGS)).get(0)));
            String attachment = uploadImage(png);
            assertTrue(data(send("DELETE", at(ATTACHMENTS + "/{id}", uploadImage(png)), 200,
                Map.of(), BodyPublishers.noBody())).required("accepted").booleanValue());

            var list = at(RECORDS).query("limit=20");
            var search = at(API + "/search").query("keyword=wire-smoke");
            var created = create(Map.of("content", "wire-smoke", "sourceType", 2,
                "tagIds", List.of(tag), "attachmentIds", List.of(attachment)));
            String recordId = id(created);
            var record = at(RECORD, recordId);
            assertEquals(recordId, id(get(list).required("items").get(0)));
            assertEquals(recordId, id(get(search).required("items").get(0)));
            assertEquals(recordId, id(post(at(RECORDS + "/duplicates"), Map.of("content", "wire-smoke")).get(0)));
            assertEquals("wire-smoke", get(record).required("content").textValue());
            var edited = mutate("PUT", record, created, Map.of("content", "wire-smoke edited"));
            var favorite = mutate("PUT", at(RECORD + "/favorite", recordId), edited, Map.of("favorite", true));
            assertTrue(favorite.required("favorite").booleanValue());
            var reminder = at(RECORD + "/reminder", recordId);
            var scheduled = mutate("PUT", reminder, favorite, Map.of("remindAt", Instant.now().plusSeconds(3600).toString()));
            var reminders = at(API + "/reminders");
            assertEquals(recordId, id(get(reminders).get(0)));
            var cleared = mutate("DELETE", reminder, scheduled, null);
            var completed = mutate("PUT", at(RECORD + "/status", recordId), cleared, Map.of("status", 1));
            assertEquals(1, completed.required("status").intValue());

            var files = at(RECORD + "/attachments", recordId);
            assertEquals(attachment, id(get(files).required("items").get(0)));
            var original = at(ATTACHMENTS + "/{id}/content", attachment);
            var thumb = original.query("variant=thumb");
            var before = ImageIO.read(new ByteArrayInputStream(png));
            var after = ImageIO.read(new ByteArrayInputStream(raw(original).body()));
            assertEquals(before.getWidth(),after.getWidth());
            assertEquals(before.getHeight(),after.getHeight());
            assertArrayEquals(pixels(before),pixels(after)); // PNG 重编码字节可变，像素必须无损。
            assertEquals("image/jpeg", raw(thumb).headers().firstValue("Content-Type").orElseThrow());
            assertEquals(attachment, post(at(RECORD + "/recognitions/{attachmentId}", recordId, attachment), null)
                .required("attachmentId").textValue());
            var recognition = at(RECORD + "/recognitions", recordId);
            assertEquals(attachment, get(recognition).get(0).required("attachmentId").textValue());

            byte[] mp3 = voiceFixture();
            var uploadedVoice = uploadVoice(mp3);
            assertTrue(uploadedVoice.required("duplicateMatches").isEmpty());
            String audio = id(uploadedVoice);
            var voiceRecord = create(Map.of("content","","sourceType",2,"attachmentIds",List.of(audio)));
            assertArrayEquals(mp3,raw(at(ATTACHMENTS+"/{id}/content",audio)).body());
            var duplicate = uploadVoice(mp3);
            assertEquals(id(voiceRecord),id(duplicate.required("duplicateMatches").get(0)));

            var second = create(Map.of("content", "批量归档样本"));
            assertEquals(1, post(at(RECORDS + "/batch"), Map.of("action", "archive", "records",
                List.of(Map.of("id", id(second), "version", second.required("version").intValue())))).required("updated").intValue());
            assertEquals(3, json.readTree(raw(at(API + "/export")).body()).required("records").size());
            var backup = raw(at(API + "/backup"));
            assertEquals("application/zip", backup.headers().firstValue("Content-Type").orElseThrow());
            String ownerToken = token;
            login("http-restore");
            assertTrue(uploadVoice(mp3).required("duplicateMatches").isEmpty(), "重复提示不跨账号");
            var recovered = multipart(at(API + "/backup/restore"), "file", "snapbox.zip", "application/zip", backup.body(), Map.of());
            assertEquals(3, recovered.required("records").intValue());
            assertEquals(2, recovered.required("attachments").intValue());
            token = ownerToken;

            // 同一连接重复读，首轮请求耗时另计；媒体耗时采样用列表中的缩略图。
            samplingReads = true;
            for (int i = 0; i < 20; i++) {
                for (var target : List.of(health, at(PROFILE), list, search, record, at(TAGS), reminders, files, recognition, avatar, thumb)) {
                    raw(target);
                }
            }
            samplingReads = false;

            var trashed = mutate("DELETE", record, completed, null);
            assertEquals(recordId, id(get(at(API + "/trash/records")).required("items").get(0)));
            var restored = mutate("PUT", at(RECORD + "/restore", recordId), trashed, null);
            var trashedAgain = mutate("DELETE", record, restored, null);
            assertTrue(write("DELETE", at(RECORD + "/permanent", recordId), 202, null, version(trashedAgain))
                .required("accepted").booleanValue());
            assertTrue(write("DELETE", tagRoute, 200, null, Map.of()).required("deleted").booleanValue());
            assertTrue(post(at(API + "/auth/logout"), null).required("loggedOut").booleanValue());
            send("GET", at(PROFILE), 401, Map.of(), BodyPublishers.noBody());
            token = firstToken;
            assertTrue(post(at(API + "/user/deletion"), Map.of("code", "http-owner-proof")).required("deleted").booleanValue());
            send("GET", at(PROFILE), 401, Map.of(), BodyPublishers.noBody());

            assertEquals(OpenApiContractTest.controllerOperations(), elapsed.keySet(), "真实 HTTP 验证应覆盖全部 OpenAPI 操作");
            elapsed.forEach(ApiHttpSmoke.this::report);
        }
    }

    private void report(String route, List<Double> times) {
        var warm = warmReads.get(route);
        if (warm == null) {
            System.out.printf(Locale.ROOT, "HTTP %s samples=%d first=%.1fms last=%.1fms%n",
                route, times.size(), times.getFirst(), times.getLast());
        } else {
            var sorted = warm.stream().sorted().toList();
            System.out.printf(Locale.ROOT, "HTTP %s first=%.1fms warmSamples=%d warmP50=%.1fms warmP95=%.1fms%n",
                route, times.getFirst(), warm.size(), percentile(sorted, 0.50), percentile(sorted, 0.95));
        }
    }

    private static double percentile(List<Double> sorted, double fraction) {
        return sorted.get((int) Math.ceil(sorted.size() * fraction) - 1);
    }

    private JsonNode login(String code) throws Exception {
        token = null;
        var login = post(at(API + "/auth/wechat"), Map.of("code", code));
        token = login.required("token").textValue();
        return login;
    }

    private JsonNode create(Map<String, ?> fields) throws Exception {
        return write("POST", at(RECORDS), 201, fields, Map.of("Idempotency-Key", UUID.randomUUID().toString()));
    }

    private JsonNode mutate(String method, Target target, JsonNode previous, Map<String, ?> fields) throws Exception {
        return write(method, target, 200, fields, version(previous));
    }

    private static Map<String, String> version(JsonNode record) {
        return Map.of("X-Record-Version", record.required("version").asText());
    }

    private String uploadImage(byte[] png) throws Exception {
        return id(multipart(at(ATTACHMENTS + "/upload"), "file", "fixture.png", "image/png", png,
            Map.of("kind", "image", "uploadKey", UUID.randomUUID().toString())));
    }

    private JsonNode uploadVoice(byte[] mp3) throws Exception {
        return multipart(at(ATTACHMENTS+"/upload"),"file","speech.mp3","audio/mpeg",mp3,
            Map.of("kind","voice","durationMs","10800","checkDuplicate","true","uploadKey",UUID.randomUUID().toString()));
    }

    private static byte[] voiceFixture() throws Exception {
        String path=System.getenv("SNAPBOX_IT_VOICE_FIXTURE");
        if (path!=null && !path.isBlank()) return Files.readAllBytes(Path.of(path));
        // 无外部样本时只验证 MP3 头、传输和存储；实际引擎另有独立测试。
        byte[] bytes=new byte[100];
        bytes[0]=(byte)0xff; bytes[1]=(byte)0xf3; bytes[2]=(byte)0x80; bytes[3]=(byte)0xc4;
        return bytes;
    }

    private static int[] pixels(BufferedImage image) {
        return image.getRGB(0,0,image.getWidth(),image.getHeight(),null,0,image.getWidth());
    }

    private static byte[] testImage() throws Exception {
        var output = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(640, 480, BufferedImage.TYPE_INT_RGB), "png", output));
        return output.toByteArray();
    }

    private static String id(JsonNode item) { return item.required("id").textValue(); }

    private JsonNode get(Target target) throws Exception { return data(raw(target)); }

    private HttpResponse<byte[]> raw(Target target) throws Exception {
        return send("GET", target, 200, Map.of(), BodyPublishers.noBody());
    }

    private JsonNode post(Target target, Map<String, ?> fields) throws Exception {
        return write("POST", target, 200, fields, Map.of());
    }

    private JsonNode write(String method, Target target, int status, Map<String, ?> fields, Map<String, String> headers) throws Exception {
        if (fields == null) return data(send(method, target, status, headers, BodyPublishers.noBody()));
        var jsonHeaders = new HashMap<>(headers);
        jsonHeaders.put("Content-Type", "application/json");
        return data(send(method, target, status, jsonHeaders, BodyPublishers.ofByteArray(json.writeValueAsBytes(fields))));
    }

    private JsonNode multipart(Target target, String part, String filename, String mime, byte[] bytes, Map<String, String> fields) throws Exception {
        String boundary = "snapbox-test-" + UUID.randomUUID();
        StringBuilder text = new StringBuilder();
        fields.forEach((name, value) -> text.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"")
            .append(name).append("\"\r\n\r\n").append(value).append("\r\n"));
        text.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"").append(part)
            .append("\"; filename=\"").append(filename).append("\"\r\nContent-Type: ").append(mime).append("\r\n\r\n");
        var body = BodyPublishers.ofByteArrays(List.of(text.toString().getBytes(StandardCharsets.UTF_8), bytes,
            ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8)));
        return data(send("POST", target, 200, Map.of("Content-Type", "multipart/form-data; boundary=" + boundary), body));
    }

    private HttpResponse<byte[]> send(String method, Target target, int expected, Map<String, String> headers,
            HttpRequest.BodyPublisher body) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(origin + target.path())).timeout(Duration.ofSeconds(20)).method(method, body);
        if (token != null) request.header("Authorization", "Bearer " + token);
        headers.forEach(request::header);
        long start = System.nanoTime();
        var response = client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        double ms = (System.nanoTime() - start) / 1_000_000.0;
        String route = method + " " + target.pattern();
        assertEquals(expected, response.statusCode(), route);
        assertTrue(response.headers().firstValue("X-Request-Id").orElse("").startsWith("req_"), route);
        if (expected < 300) {
            elapsed.computeIfAbsent(route, ignored -> new ArrayList<>()).add(ms);
            if (samplingReads) warmReads.computeIfAbsent(route, ignored -> new ArrayList<>()).add(ms);
        }
        return response;
    }

    private JsonNode data(HttpResponse<byte[]> response) throws Exception {
        var envelope = json.readTree(response.body());
        assertEquals(0, envelope.required("code").intValue());
        assertEquals(response.headers().firstValue("X-Request-Id").orElseThrow(), envelope.required("requestId").textValue());
        return envelope.required("data");
    }

    private static Target at(String pattern, String... values) {
        String path = pattern;
        for (String value : values) path = path.replaceFirst("\\{[a-zA-Z]+}", value);
        return new Target(pattern, path);
    }

    private record Target(String pattern, String path) {
        Target query(String query) { return new Target(pattern, path + "?" + query); }
    }
}
