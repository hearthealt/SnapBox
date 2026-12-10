package com.snapbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.entity.ReminderDelivery;
import com.snapbox.entity.ReminderDelivery.Status;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.integration.wechat.WechatCodeExchange;
import com.snapbox.integration.wechat.WechatReminderClient;
import com.snapbox.integration.wechat.WechatReminderPolicy;
import com.snapbox.mapper.RecordMapper;
import com.snapbox.mapper.ReminderDeliveryMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.Sessions;
import com.snapbox.service.impl.ReminderDispatch;
import com.snapbox.storage.LocalMediaStorage;
import jakarta.servlet.http.Cookie;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.mock.mockito.SpyBean;
import org.springframework.context.ApplicationContext;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {"server.address=127.0.0.1", "snapbox.wechat-reminders.enabled=false", "SNAPBOX_ADMIN_ENABLED=false"})
@AutoConfigureMockMvc
@ActiveProfiles("local")
@EnabledIfEnvironmentVariable(named = "SNAPBOX_IT_DB_URL", matches = "jdbc:mysql://127\\.0\\.0\\.1:[0-9]+/snapbox_it_[a-f0-9]+")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class TextApiMySqlTest {
    private static final String RECORDS = "/api/v1/records";
    @LocalServerPort int port;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource db;
    @Autowired LocalMediaStorage storage;
    @Autowired ApplicationContext context;
    @Autowired Sessions sessions;
    @Autowired ReminderDeliveryMapper deliveries;
    @Autowired UserMapper users;
    @Autowired RecordMapper records;
    @Autowired PlatformTransactionManager transactions;
    @SpyBean WechatReminderPolicy servicePolicy;
    @MockBean WechatCodeExchange wechatLogin;
    @MockBean LocalMediaText mediaText;

    @DynamicPropertySource
    static void dataSource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("SNAPBOX_IT_DB_URL"));
        registry.add("spring.datasource.username", () -> System.getenv("SNAPBOX_IT_DB_USER"));
        registry.add("spring.datasource.password", () -> System.getenv("SNAPBOX_IT_DB_PASSWORD"));
        String media = java.nio.file.Path.of("target", "integration-media-"+UUID.randomUUID()).toAbsolutePath().toString();
        registry.add("snapbox.media.directory", () -> media);
    }

    @BeforeEach
    void mockWechatLogin() {
        // 固定身份仅在测试注入，打包后的服务不能通过环境变量启用演示账号。
        when(wechatLogin.exchange(anyString(), org.mockito.ArgumentMatchers.any())).thenAnswer(call -> switch (call.getArgument(0, String.class)) {
            case "local-alice" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-alice");
            case "local-bob" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-bob");
            case "local-delete", "local-delete-proof" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-delete");
            case "local-backup" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-backup");
            case "local-restore" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-restore");
            case "local-zone" -> new WechatCodeExchange.Identity("snapbox-local", "fixture-zone");
            case "local-batch", "local-dups", "local-cycle" -> new WechatCodeExchange.Identity("snapbox-local", call.getArgument(0, String.class));
            default -> throw ApiProblem.badRequest("登录凭证无效或已过期");
        });
    }

    @BeforeAll
    void initializeFreshTestDatabase() {
        String schema = jdbc.queryForObject("SELECT DATABASE()", String.class);
        assertNotNull(schema);
        assertTrue(schema.matches("snapbox_it_[a-f0-9]+"), "测试只允许连接一次性专用库");
        int tables = jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()", Integer.class);
        assertEquals(0, tables, "请指定全新的空测试库；测试不会删除已有表");
        // 用实际交付的首版 SQL 建空测试库；不依赖历史迁移或开发库数据。
        var schemaFile = new FileSystemResource("database/snapbox-v1.sql");
        if (!schemaFile.exists()) schemaFile = new FileSystemResource("snapbox-server/database/snapbox-v1.sql");
        var schemaLoader = new ResourceDatabasePopulator(schemaFile);
        schemaLoader.setSqlScriptEncoding("UTF-8");
        schemaLoader.execute(db);
    }

    @Test
    void healthProbeReadsTheCompleteSchema() throws Exception {
        mvc.perform(get("/healthz")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void everyDocumentedOperationWorksOverHttp() throws Exception {
        var owner = new WechatCodeExchange.Identity("snapbox-local", "fixture-http-owner");
        doReturn(owner).when(wechatLogin).exchange(org.mockito.ArgumentMatchers.eq("http-owner"), org.mockito.ArgumentMatchers.any());
        doReturn(owner).when(wechatLogin).exchange(org.mockito.ArgumentMatchers.eq("http-owner-proof"), org.mockito.ArgumentMatchers.any());
        doReturn(new WechatCodeExchange.Identity("snapbox-local", "fixture-http-restore"))
            .when(wechatLogin).exchange(org.mockito.ArgumentMatchers.eq("http-restore"), org.mockito.ArgumentMatchers.any());
        when(mediaText.available("image")).thenReturn(true);
        when(mediaText.read(eq("image"), any())).thenReturn("合成 OCR 结果");
        new ApiHttpSmoke(port, json).verify();
    }

    @Test
    void wechatReminderIsVersionedPrivateAndOnlyDispatchedOnce() throws Exception {
        var alice = login("local-alice");
        var bob = login("local-bob");
        var created = body(create(alice, UUID.randomUUID().toString(), Map.of("content", "模拟提醒"))
            .andExpect(status().isCreated()).andReturn()).required("data");
        String id = created.required("id").textValue();
        String path = RECORDS + "/" + id + "/reminder";
        String template = "fixture-reminder-template";
        var at = Instant.now().plusSeconds(3600).truncatedTo(ChronoUnit.MILLIS);
        var utc = LocalDateTime.ofInstant(at, ZoneOffset.UTC);
        var write = json.writeValueAsBytes(Map.of("remindAt", at.toString(), "wechatTemplateId", template, "repeat", "daily"));
        doReturn(template).when(servicePolicy).templateFor("snapbox-local");
        doReturn("developer").when(servicePolicy).targetState();

        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION, bob.bearer()).header("X-Record-Version", 1)
                .contentType(MediaType.APPLICATION_JSON).content(write)).andExpect(status().isNotFound());
        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION, alice.bearer()).header("X-Record-Version", 1)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("remindAt", at.toString(), "wechatTemplateId", "other"))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.wechatReminderStatus").doesNotExist());
        assertNull(deliveries.status(Long.parseLong(alice.id()), Long.parseLong(id), utc));
        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION, alice.bearer()).header("X-Record-Version", 2)
                .contentType(MediaType.APPLICATION_JSON).content(write)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.wechatReminderTemplateId").value(template))
            .andExpect(jsonPath("$.data.wechatReminderStatus").value("PENDING"));
        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION, alice.bearer()).header("X-Record-Version", 2)
                .contentType(MediaType.APPLICATION_JSON).content(write)).andExpect(status().isConflict());
        // 无关的记录修改不会误取消提醒。
        mvc.perform(put(RECORDS + "/" + id + "/favorite").header(HttpHeaders.AUTHORIZATION, alice.bearer())
                .header("X-Record-Version", 3).contentType(MediaType.APPLICATION_JSON).content("{\"favorite\":true}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.wechatReminderStatus").value("PENDING"));
        var oldJob = deliveries.due(utc.minusSeconds(1), utc).stream().filter(job -> job.recordId() == Long.parseLong(id)).findFirst().orElseThrow();

        // 用隔离时钟和合成微信适配器运行真实 MySQL 调度，不请求微信。
        var policy = mock(WechatReminderPolicy.class);
        when(policy.enabled()).thenReturn(true);
        when(policy.templateFor("snapbox-local")).thenReturn(template);
        when(policy.targetState()).thenReturn("developer");
        var sender = mock(WechatReminderClient.class);
        var sends = new AtomicInteger();
        when(sender.prepare()).thenReturn((recipient, tmpl, state, record, remindAt, zone) -> {
            assertEquals("fixture-alice", recipient);
            assertEquals(Long.parseLong(id), record);
            assertEquals(template, tmpl);
            assertEquals(utc, remindAt);
            sends.incrementAndGet();
            return new WechatReminderClient.Result(Status.SENT, 0);
        });
        var clock = Clock.fixed(at.plusSeconds(5), ZoneOffset.UTC);
        var one = new ReminderDispatch(deliveries, users, records, policy, sender, clock, transactions);
        var two = new ReminderDispatch(deliveries, users, records, policy, sender, clock, transactions);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(one::sweep);
            var b = executor.submit(two::sweep);
            a.get(10, TimeUnit.SECONDS);
            b.get(10, TimeUnit.SECONDS);
        }
        assertEquals(1, sends.get());
        assertEquals(Status.SENT, deliveries.status(Long.parseLong(alice.id()), Long.parseLong(id), utc));
        new ReminderDispatch(deliveries, users, records, policy, sender, Clock.fixed(at.plusSeconds(86_405), ZoneOffset.UTC), transactions).sweep();
        assertEquals(1, sends.get(), "下一次站内循环不得复用微信通知授权");

        mvc.perform(put(path).header(HttpHeaders.AUTHORIZATION, alice.bearer()).header("X-Record-Version", 4)
                .contentType(MediaType.APPLICATION_JSON).content(write)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.wechatReminderStatus").value("PENDING"));
        assertEquals(0, deliveries.finish(oldJob, Status.FAILED, 43101, utc.plusSeconds(5)));
        mvc.perform(delete(path).header(HttpHeaders.AUTHORIZATION, alice.bearer()).header("X-Record-Version", 5))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.remindAt").doesNotExist());
        assertNull(deliveries.status(Long.parseLong(alice.id()), Long.parseLong(id), utc));
        one.sweep();
        assertEquals(1, sends.get());
    }

    @Test
    void profileEditsArePrivateAndPersistAcrossLogin() throws Exception {
        final String profile = "/api/v1/user/profile";
        var alice = login("local-alice");
        var bob = login("local-bob");
        var image = new BufferedImage(260, 180, BufferedImage.TYPE_INT_ARGB);
        var bytes = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(image, "png", bytes));
        var avatar = new MockMultipartFile("avatar", "fixture.png", "image/png", bytes.toByteArray());
        mvc.perform(multipart(profile).file(avatar)).andExpect(status().isUnauthorized());
        mvc.perform(post(profile).header(HttpHeaders.AUTHORIZATION, alice.bearer())
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("nickname", "新昵称", "userId", bob.id()))))
            .andExpect(status().isBadRequest());
        mvc.perform(post(profile).header(HttpHeaders.AUTHORIZATION, alice.bearer())
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("nickname", "  收纳员 📎 "))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.nickname").value("收纳员 📎"));
        var changed = mvc.perform(multipart(profile).file(avatar).param("nickname", "整理员")
                .header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.nickname").value("整理员"))
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
        String avatarPath = body(changed).path("data").path("avatarPath").textValue();
        assertEquals("/api/v1/user/profile/avatar",avatarPath);
        assertTrue(jdbc.queryForObject("SELECT avatar_path FROM sb_user WHERE id=?",String.class,alice.id()).startsWith("avatars/"));
        mvc.perform(get(avatarPath)).andExpect(status().isUnauthorized());
        mvc.perform(get(avatarPath).header(HttpHeaders.AUTHORIZATION,bob.bearer())).andExpect(status().isNotFound());
        byte[] thumbnail=mvc.perform(get(avatarPath).header(HttpHeaders.AUTHORIZATION,alice.bearer()))
            .andExpect(status().isOk()).andExpect(content().contentType(MediaType.IMAGE_JPEG)).andReturn().getResponse().getContentAsByteArray();
        try (var input = new ByteArrayInputStream(thumbnail)) {
            var decoded = ImageIO.read(input);
            assertEquals(160, decoded.getWidth());
            assertEquals(160, decoded.getHeight());
        }
        mvc.perform(get(profile).header(HttpHeaders.AUTHORIZATION, bob.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.nickname").value("收纳用户"))
            .andExpect(jsonPath("$.data.avatarPath").doesNotExist());
        mvc.perform(multipart(profile).file(new MockMultipartFile("avatar", "fake.png", "image/png", new byte[] {1, 2, 3}))
                .param("nickname", "不能部分保存").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isUnprocessableEntity());
        mvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk());
        var relogin = login("local-alice");
        mvc.perform(get(profile).header(HttpHeaders.AUTHORIZATION, relogin.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.nickname").value("整理员"))
            .andExpect(jsonPath("$.data.avatarPath").value(avatarPath));
    }

    @Test
    void deletionRequiresMatchingWechatAndRetiresAllPrivateData() throws Exception {
        var owner=login("local-delete");
        var otherDevice=login("local-delete");
        var otherUser=login("local-bob");
        var otherRecord=saveText(otherUser,"其他账号不受注销影响");
        var bytes=new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(64,64,BufferedImage.TYPE_INT_RGB),"png",bytes));
        byte[] png=bytes.toByteArray();
        String proof="{\"code\":\"local-delete-proof\"}";
        String deletion="/api/v1/user/deletion";
        String profile="/api/v1/user/profile";
        mvc.perform(multipart(profile).file(new MockMultipartFile("avatar","avatar.png","image/png",png))
            .header(HttpHeaders.AUTHORIZATION,owner.bearer())).andExpect(status().isOk());
        var mediaIds=new ArrayList<String>();
        for (int i=0;i<2;i++) {
            var upload=mvc.perform(multipart("/api/v1/attachments/upload")
                .file(new MockMultipartFile("file","image.png","image/png",png))
                .param("kind","image").param("uploadKey",UUID.randomUUID().toString())
                .header(HttpHeaders.AUTHORIZATION,owner.bearer())).andExpect(status().isOk()).andReturn();
            mediaIds.add(body(upload).required("data").required("id").textValue());
        }
        var tagReply=mvc.perform(post("/api/v1/tags").header(HttpHeaders.AUTHORIZATION,owner.bearer())
            .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"注销用标签\"}"))
            .andExpect(status().isOk()).andReturn();
        String tag=body(tagReply).required("data").required("id").textValue();
        String record=body(create(owner,UUID.randomUUID().toString(),Map.of("content","待注销的图文",
            "attachmentIds",List.of(mediaIds.getFirst()),"tagIds",List.of(tag))).andExpect(status().isCreated()).andReturn())
            .required("data").required("id").textValue();
        String trashed=saveText(owner,"回收站也要清空");
        mvc.perform(delete(RECORDS+"/"+trashed).header(HttpHeaders.AUTHORIZATION,owner.bearer())
            .header("X-Record-Version",1)).andExpect(status().isOk());
        var time=Instant.now().plusSeconds(3600).truncatedTo(ChronoUnit.MILLIS);
        var utc=LocalDateTime.ofInstant(time,ZoneOffset.UTC);
        deliveries.add(new ReminderDelivery(Long.parseLong(record),Long.parseLong(owner.id()),2,utc,"deletion-template","developer"));
        jdbc.update("UPDATE sb_record SET version=2,remind_at=? WHERE id=?",utc,record);
        var paths=new ArrayList<>(jdbc.queryForList("SELECT stored_path FROM sb_attachment WHERE user_id=? UNION ALL SELECT thumb_path FROM sb_attachment WHERE user_id=?",
            String.class,owner.id(),owner.id()));
        paths.add(jdbc.queryForObject("SELECT avatar_path FROM sb_user WHERE id=?",String.class,owner.id()));
        assertEquals(5,paths.size());
        for(String path:paths) assertTrue(Files.isRegularFile(storage.read(path)));

        mvc.perform(post(deletion).contentType(MediaType.APPLICATION_JSON).content(proof)).andExpect(status().isUnauthorized());
        mvc.perform(post(deletion).header(HttpHeaders.AUTHORIZATION,owner.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"code\":\"local-bob\"}")).andExpect(status().isUnprocessableEntity());
        mvc.perform(get(RECORDS+"/"+record).header(HttpHeaders.AUTHORIZATION,otherDevice.bearer())).andExpect(status().isOk());
        mvc.perform(post(deletion).header(HttpHeaders.AUTHORIZATION,owner.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content(proof)).andExpect(status().isOk()).andExpect(jsonPath("$.data.deleted").value(true));

        for (var session : List.of(owner,otherDevice)) {
            mvc.perform(get(profile).header(HttpHeaders.AUTHORIZATION,session.bearer())).andExpect(status().isUnauthorized());
            mvc.perform(get("/api/v1/attachments/"+mediaIds.getFirst()+"/content").header(HttpHeaders.AUTHORIZATION,session.bearer()))
                .andExpect(status().isUnauthorized());
        }
        for (String table : List.of("sb_session","sb_attachment","sb_record","sb_record_tag","sb_tag","sb_idempotency_key","sb_reminder_delivery")) {
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM "+table+" WHERE user_id=?",Integer.class,owner.id()),table);
        }
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM sb_user WHERE id=?",Integer.class,owner.id()));
        for (String path:paths) {
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM sb_media_gc WHERE path=?",Integer.class,path));
            jdbc.update("UPDATE sb_media_gc SET eligible_at=UTC_TIMESTAMP(3) WHERE path=?",path);
        }
        ReflectionTestUtils.invokeMethod(context.getBean("mediaCleanup"),"sweep");
        for (String path:paths) {
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM sb_media_gc WHERE path=?",Integer.class,path));
            assertThrows(ApiProblem.class,()->storage.read(path));
        }
        mvc.perform(get(RECORDS+"/"+otherRecord).header(HttpHeaders.AUTHORIZATION,otherUser.bearer())).andExpect(status().isOk());
        var fresh=login("local-delete");
        assertNotEquals(owner.id(),fresh.id());
        mvc.perform(get(RECORDS).header(HttpHeaders.AUTHORIZATION,fresh.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isEmpty());
    }

    @Test
    void profileZoneAndRecognitionOverridesPersistWithoutMovingAnExistingReminder() throws Exception {
        var owner=login("local-zone");
        String content="电话 13800000000";
        String id=saveText(owner,content), path=RECORDS+"/"+id;
        String profile="/api/v1/user/profile";
        var instant=Instant.now().plusSeconds(7200).truncatedTo(ChronoUnit.MILLIS);
        var headers=new HttpHeaders();
        headers.set(HttpHeaders.AUTHORIZATION,owner.bearer());
        mvc.perform(put(path+"/reminder").headers(headers).header("X-Record-Version",1)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("remindAt",instant.toString()))))
            .andExpect(status().isOk());
        mvc.perform(post(profile).headers(headers).contentType(MediaType.APPLICATION_JSON).content("{\"zoneId\":\"bad-zone\"}"))
            .andExpect(status().isUnprocessableEntity());
        mvc.perform(post(profile).headers(headers).contentType(MediaType.APPLICATION_JSON).content("{\"zoneId\":\"America/New_York\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.zoneId").value("America/New_York"));
        var otherDevice=login("local-zone");
        mvc.perform(get(profile).header(HttpHeaders.AUTHORIZATION,otherDevice.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.zoneId").value("America/New_York"));
        var changed=body(mvc.perform(put(path).headers(headers).header("X-Record-Version",2).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("content",content,"recognitionOverride",Map.of("phone","010-12345678","address","")))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").value(content))
            .andExpect(jsonPath("$.data.recognizedData.phone").value("13800000000"))
            .andExpect(jsonPath("$.data.recognitionOverride.phone").value("010-12345678"))
            .andExpect(jsonPath("$.data.recognitionOverride.address").value("")).andReturn()).required("data");
        assertEquals(instant,Instant.parse(changed.required("remindAt").textValue()));
        mvc.perform(put(path).headers(headers).header("X-Record-Version",3).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("content",content,"recognitionOverride",Map.of()))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.recognitionOverride.phone").doesNotExist());
        mvc.perform(get(RECORDS+"/"+saveText(owner,"使用新时区")).headers(headers)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.zoneId").value("America/New_York"));
    }

    @Test
    void imageUploadBindsOnlyOnceAndFollowsVisibilityThroughTrashAndPurge() throws Exception {
        var alice=login("local-alice"); var bob=login("local-bob");
        var buffer=new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(640,480,BufferedImage.TYPE_INT_RGB),"png",buffer));
        var file=new MockMultipartFile("file","screenshot.png","image/png",buffer.toByteArray());
        String key=UUID.randomUUID().toString();
        var upload=mvc.perform(multipart("/api/v1/attachments/upload").file(file).param("uploadKey",key)
            .header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.status").value("STAGED")).andReturn();
        String mediaId=body(upload).required("data").required("id").textValue();
        String path="/api/v1/attachments/"+mediaId+"/content";
        mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isNotFound());
        mvc.perform(multipart("/api/v1/attachments/upload").file(file).param("uploadKey",key)
            .header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(mediaId));
        create(bob,UUID.randomUUID().toString(),Map.of("attachmentIds",List.of(mediaId))).andExpect(status().isNotFound());
        var created=create(alice,UUID.randomUUID().toString(),Map.of("title","合成截图","sourceType",2,"attachmentIds",List.of(mediaId)))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.data.contentType").value(6)).andReturn();
        String id=body(created).required("data").required("id").textValue(),url=RECORDS+"/"+id;
        String stored=jdbc.queryForObject("SELECT stored_path FROM sb_attachment WHERE id=?",String.class,mediaId);
        assertTrue(stored.matches("images/[0-9]{4}/[0-9]{2}/[0-9]{2}/[a-f0-9-]{36}[.]png"));
        mvc.perform(get(url).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.attachments[0].path").value(path));
        mvc.perform(get(RECORDS).param("keyword","合成截图").param("contentType","6").header(HttpHeaders.AUTHORIZATION,alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].coverPath").value(path+"?variant=thumb"));
        var original=mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk())
            .andExpect(content().contentType(MediaType.IMAGE_PNG)).andReturn().getResponse().getContentAsByteArray();
        assertEquals(640,ImageIO.read(new ByteArrayInputStream(original)).getWidth());
        mvc.perform(get(path).param("variant","thumb").header(HttpHeaders.AUTHORIZATION,alice.bearer()))
            .andExpect(status().isOk()).andExpect(content().contentType(MediaType.IMAGE_JPEG));
        mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,bob.bearer())).andExpect(status().isNotFound());
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",1)).andExpect(status().isOk());
        mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/trash/records").header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items[0].id").value(id));
        mvc.perform(put(url+"/restore").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",2)).andExpect(status().isOk());
        mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk());
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",3)).andExpect(status().isOk());
        mvc.perform(delete(url+"/permanent").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",4)).andExpect(status().isAccepted());
        assertEquals("DELETING",jdbc.queryForObject("SELECT status FROM sb_attachment WHERE id=?",String.class,mediaId));
    }

    @Test
    void organizationActionsCheckVersionsAndOwner() throws Exception {
        var alice=login("local-alice"); var bob=login("local-bob");
        String tag=body(mvc.perform(post("/api/v1/tags").header(HttpHeaders.AUTHORIZATION,alice.bearer())
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("name","隔离样本"))))
            .andExpect(status().isOk()).andReturn()).required("data").required("id").textValue();
        mvc.perform(put("/api/v1/tags/"+tag).header(HttpHeaders.AUTHORIZATION,bob.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("name","不能改名")))).andExpect(status().isNotFound());
        String id=body(create(alice,UUID.randomUUID().toString(),Map.of("content","联调组织样本","tagIds",List.of(tag)))
            .andExpect(status().isCreated()).andReturn()).required("data").required("id").textValue();
        String url=RECORDS+"/"+id;
        mvc.perform(put(url).header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",1)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("content","修改后的正文 https://example.org", "tagIds",List.of(tag)))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.contentType").value(1)).andExpect(jsonPath("$.data.version").value(2));
        mvc.perform(put(url+"/favorite").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",1)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("favorite",true))))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(40901));
        mvc.perform(put(url+"/favorite").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",2)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("favorite",true))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.favorite").value(true));
        mvc.perform(get("/api/v1/search").param("keyword","隔离样本").param("favorite","true").param("tagId",tag)
            .header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].id").value(id));
        mvc.perform(put(url+"/reminder").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",3)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("remindAt",java.time.Instant.now().plusSeconds(7200).toString()))))
            .andExpect(status().isOk());
        mvc.perform(get("/api/v1/reminders").header(HttpHeaders.AUTHORIZATION,alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].id").value(id));
        mvc.perform(put(url+"/status").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",4)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("status",2))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.remindAt").doesNotExist());
        mvc.perform(get("/api/v1/export").header(HttpHeaders.AUTHORIZATION,alice.bearer()))
            .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL,"no-store"))
            .andExpect(jsonPath("$.records").isArray());
        mvc.perform(delete("/api/v1/tags/"+tag).header(HttpHeaders.AUTHORIZATION,alice.bearer())).andExpect(status().isOk());
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",5)).andExpect(status().isOk());
        mvc.perform(delete(url+"/permanent").header(HttpHeaders.AUTHORIZATION,alice.bearer()).header("X-Record-Version",6)).andExpect(status().isAccepted());
    }

    @Test
    void loginWriteReadAndLogoutRespectAccountAndSessionBoundaries() throws Exception {
        mvc.perform(get("/healthz")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
        Login alice = login("local-alice");
        Login secondDevice = login("local-alice");
        Login bob = login("local-bob");
        assertEquals(alice.id(), secondDevice.id());
        assertNotEquals(alice.token(), secondDevice.token());
        assertNotEquals(alice.id(), bob.id());

        String original = "  一段原文 📎\n保留空格  ";
        String key = UUID.randomUUID().toString();
        MvcResult created = create(alice, key, Map.of("content", original, "sourceType", 1))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.data.title").value("一段原文 📎"))
            .andExpect(jsonPath("$.data.version").value(1)).andExpect(header().string("Cache-Control", "no-store"))
            .andReturn();
        JsonNode response = body(created);
        String id = response.path("data").path("id").textValue();
        assertNotNull(id);
        assertTrue(id.matches("[1-9][0-9]*"));
        assertEquals("/api/v1/records/" + id, created.getResponse().getHeader("Location"));
        assertEquals(response.path("requestId").textValue(), created.getResponse().getHeader("X-Request-Id"));
        mvc.perform(get(RECORDS + "/" + id).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").value(original))
            .andExpect(jsonPath("$.data.attachmentIds").isEmpty());
        mvc.perform(get(RECORDS + "/" + id).header(HttpHeaders.AUTHORIZATION, bob.bearer()))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value(40400));
        mvc.perform(get(RECORDS + "/9223372036854775807").header(HttpHeaders.AUTHORIZATION, bob.bearer()))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value(40400));
        create(bob, key, Map.of("content", "另一个账号使用同一个键"))
            .andExpect(status().isCreated());

        mvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.loggedOut").value(true));
        mvc.perform(get(RECORDS + "/" + id).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value(40100));
        mvc.perform(get("/api/v1/user/profile").header(HttpHeaders.AUTHORIZATION, secondDevice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(alice.id()));
    }

    @Test
    void concurrentRetriesReturnTheSameRecordAndConflictOnChangedInput() throws Exception {
        Login alice = login("local-alice");
        String key = UUID.randomUUID().toString();
        Map<String, String> draft = Map.of("content", "并发写入 " + key);
        CountDownLatch start = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var a = workers.submit(() -> { start.await(); return create(alice, key, draft).andReturn(); });
            var b = workers.submit(() -> { start.await(); return create(alice, key, draft).andReturn(); });
            start.countDown();
            MvcResult first = a.get(15, TimeUnit.SECONDS);
            MvcResult second = b.get(15, TimeUnit.SECONDS);
            assertEquals(List.of(200, 201), List.of(first.getResponse().getStatus(), second.getResponse().getStatus())
                .stream().sorted().toList());
            assertEquals(body(first).path("data"), body(second).path("data"));
            String id = body(first).path("data").path("id").textValue();
            assertNotNull(id);
            create(alice, key, Map.of("content", "改了正文"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(40902));
            jdbc.update("UPDATE sb_record SET deleted_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND id = ?", alice.id(), id);
            mvc.perform(get(RECORDS + "/" + id).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value(40400));
            create(alice, key, draft).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(40902));
        }
    }

    @Test
    void expiredReceiptCannotSilentlyCreateAnotherRecord() throws Exception {
        Login bob = login("local-bob");
        String key = UUID.randomUUID().toString();
        Map<String, String> draft = Map.of("content", "过期重试");
        create(bob, key, draft).andExpect(status().isCreated());
        jdbc.update("UPDATE sb_idempotency_key SET expires_at = created_at WHERE user_id = ? AND client_key = ?", bob.id(), key);
        create(bob, key, draft).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value(40902));
    }

    @Test
    void rejectsForgedScopeAndIncomingFieldsWithoutLeakingInput() throws Exception {
        Login alice = login("local-alice");
        mvc.perform(get("/api/v1/user/profile").param("Authorization", alice.bearer())
            .cookie(new Cookie("satoken", alice.token())))
            .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/user/profile").header(HttpHeaders.AUTHORIZATION, alice.bearer(), alice.bearer()))
            .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/wechat").contentType(MediaType.APPLICATION_JSON)
            .content("{\"code\":\"local-alice\",\"openid\":\"untrusted\"}"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        create(alice, UUID.randomUUID().toString(), Map.of("content", "无效写入", "userId", "1"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        create(alice, UUID.randomUUID().toString(), Map.of("content", "\t  "))
            .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value(42200));
        create(alice, UUID.randomUUID().toString(), Map.of("content", 123))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        create(alice, "invalid-key", Map.of("content", "正文"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        create(alice, UUID.randomUUID().toString(), Map.of("content", "x".repeat(161 * 1024)))
            .andExpect(status().isPayloadTooLarge()).andExpect(jsonPath("$.code").value(41300));
    }

    @Test
    void pagesByTimeAndIdAndNeverReturnsHiddenRecords() throws Exception {
        Login alice = login("local-alice");
        Login bob = login("local-bob");
        // 其他用例共用临时库。保留本用例之前的可见记录，测试不依赖执行顺序。
        List<String> existing = jdbc.queryForList("""
            SELECT id FROM sb_record WHERE user_id = ? AND status IN (0, 1)
              AND deleted_at IS NULL AND purge_requested_at IS NULL
            ORDER BY created_at DESC, id DESC
            """, Long.class, alice.id()).stream().map(String::valueOf).toList();
        String sameTimeLow = saveText(alice, "同一毫秒，较小 ID");
        String sameTimeMid = saveText(alice, "同一毫秒，已完成");
        String sameTimeHigh = saveText(alice, "📎".repeat(130));
        String earlier = saveText(alice, "创建时间较早，ID 反而更大");
        String archived = saveText(alice, "归档不得出现在收纳列表");
        String deleted = saveText(alice, "回收不得出现在收纳列表");
        String purging = saveText(alice, "待清理不得出现在收纳列表");
        String foreign = saveText(bob, "他人的数据不得出现在列表");
        LocalDateTime tie = LocalDateTime.parse("2090-07-02T10:00:00.123");
        LocalDateTime hiddenTime = tie.plusSeconds(1);
        jdbc.update("UPDATE sb_record SET created_at = ? WHERE id IN (?, ?, ?)",
            tie, sameTimeLow, sameTimeMid, sameTimeHigh);
        jdbc.update("UPDATE sb_record SET created_at = ? WHERE id = ?", tie.minusNanos(1_000_000), earlier);
        jdbc.update("UPDATE sb_record SET status = 1 WHERE id = ?", sameTimeMid);
        jdbc.update("UPDATE sb_record SET is_favorite = 1 WHERE id = ?", sameTimeHigh);
        jdbc.update("UPDATE sb_record SET created_at = ? WHERE id IN (?, ?, ?, ?)",
            hiddenTime, archived, deleted, purging, foreign);
        jdbc.update("UPDATE sb_record SET status = 2 WHERE id = ?", archived);
        jdbc.update("UPDATE sb_record SET deleted_at = ? WHERE id = ?", hiddenTime, deleted);
        jdbc.update("UPDATE sb_record SET purge_requested_at = ? WHERE id = ?", hiddenTime, purging);

        var expected = new ArrayList<>(List.of(sameTimeHigh, sameTimeMid, sameTimeLow, earlier));
        expected.addAll(existing);
        var actual = new ArrayList<String>();
        String cursor = null;
        for (int offset = 0; offset < expected.size(); offset += 2) {
            MockHttpServletRequestBuilder request = get(RECORDS).param("limit", "2")
                .header(HttpHeaders.AUTHORIZATION, alice.bearer());
            if (cursor != null) request.param("cursor", cursor);
            MvcResult result = mvc.perform(request).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn();
            JsonNode page = body(result).required("data");
            JsonNode items = page.required("items");
            assertEquals(Math.min(2, expected.size() - offset), items.size());
            for (JsonNode item : items) {
                assertFalse(item.has("content"));
                assertFalse(item.has("note"));
                actual.add(item.required("id").textValue());
            }
            cursor = page.required("nextCursor").textValue();
            if (offset + 2 < expected.size()) {
                assertNotNull(cursor);
            } else {
                assertTrue(page.get("nextCursor").isNull());
            }
            if (offset == 0) {
                assertTrue(items.get(0).required("favorite").booleanValue());
                assertEquals("📎".repeat(120), items.get(0).required("excerpt").textValue());
                assertEquals(1, items.get(1).required("status").intValue());
                mvc.perform(get(RECORDS).param("cursor", cursor).header(HttpHeaders.AUTHORIZATION, bob.bearer()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40002));
            }
        }
        assertEquals(expected, actual);
        mvc.perform(get(RECORDS + "/" + archived).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value(2));
    }

    @Test
    void rejectsInvalidListParametersAndRequiresLogin() throws Exception {
        mvc.perform(get(RECORDS)).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value(40100));
        Login alice = login("local-alice");
        for (String invalid : List.of("", "0", "51", "1.5", "01", "20 ")) {
            mvc.perform(get(RECORDS).param("limit", invalid).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        }
        mvc.perform(get(RECORDS).param("limit", "1", "2").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        mvc.perform(get(RECORDS).param("userId", "2").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40001));
        mvc.perform(get(RECORDS).param("cursor", "").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40002));
        mvc.perform(get(RECORDS).param("cursor", "first", "second").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(40002));
        mvc.perform(get(RECORDS).param("limit", "50").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk());
    }

    @Test
    void sessionDigestPersistsAndExpiredTokenCannotBeUsed() throws Exception {
        var alice = login("local-alice");
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(alice.token().getBytes(StandardCharsets.US_ASCII));
        assertEquals(alice.id(), jdbc.queryForObject("SELECT user_id FROM sb_session WHERE token_digest = ?", String.class, digest));
        mvc.perform(get("/api/v1/user/profile").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(alice.id()));
        jdbc.update("UPDATE sb_session SET expires_at = created_at WHERE token_digest = ?", digest);
        mvc.perform(get("/api/v1/user/profile").header(HttpHeaders.AUTHORIZATION, alice.bearer()))
            .andExpect(status().isUnauthorized());
        sessions.sweepExpired();
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM sb_session WHERE token_digest = ?", Integer.class, digest));
    }

    @Test
    void lockedAccountCannotLogInOrUseExistingSession() throws Exception {
        Login alice = login("local-alice");
        LocalDateTime previousLogin = LocalDateTime.parse("2020-01-01T00:00:00");
        jdbc.update("UPDATE sb_user SET status = 'LOCKED', last_login_at = ? WHERE id = ?", previousLogin, alice.id());
        try {
            mvc.perform(post("/api/v1/auth/wechat").contentType(MediaType.APPLICATION_JSON)
                .content("{\"code\":\"local-alice\"}"))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.data.token").doesNotExist());
            // 登录失败必须回滚 upsert，不能更新锁定账号的最后登录时间。
            LocalDateTime persisted = jdbc.queryForObject("SELECT last_login_at FROM sb_user WHERE id = ?",
                LocalDateTime.class, alice.id());
            assertEquals(previousLogin, persisted);
            mvc.perform(get(RECORDS).header(HttpHeaders.AUTHORIZATION, alice.bearer()))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value(40100));
        } finally {
            jdbc.update("UPDATE sb_user SET status = 'ACTIVE' WHERE id = ?", alice.id());
        }
    }

    @Test
    void recognitionRunsForOwnedMediaAndAddsSearchableTextWithoutEditingTheRecord() throws Exception {
        var alice = login("local-alice");
        var bob = login("local-bob");
        var imageBytes = new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(300, 160, BufferedImage.TYPE_INT_RGB), "png", imageBytes));
        String image = stageRecognitionFile(alice, "image", new MockMultipartFile("file", "fixture.png", "image/png", imageBytes.toByteArray()));
        // 自造帧头只测试上传链路；语音引擎由替身驱动，真实解码另有本机测试。
        byte[] mp3 = new byte[100];
        mp3[0] = (byte) 0xff; mp3[1] = (byte) 0xf3; mp3[2] = (byte) 0x80; mp3[3] = (byte) 0xc4;
        String voice = stageRecognitionFile(alice, "voice", new MockMultipartFile("file", "fixture.mp3", "audio/mpeg", mp3));
        String id = body(create(alice, UUID.randomUUID().toString(),
            Map.of("content", "合成测试原文", "sourceType", 2, "attachmentIds", List.of(image, voice)))
            .andExpect(status().isCreated()).andReturn()).required("data").required("id").textValue();
        String url = RECORDS + "/" + id, recognition = url + "/recognitions";
        var owner = alice.bearer();
        mvc.perform(get(recognition)).andExpect(status().isUnauthorized());
        mvc.perform(get(recognition).header(HttpHeaders.AUTHORIZATION, bob.bearer())).andExpect(status().isNotFound());
        mvc.perform(post(recognition + "/" + image).header(HttpHeaders.AUTHORIZATION, bob.bearer())).andExpect(status().isNotFound());
        String differentRecord = saveText(alice, "不含附件的同账号记录");
        mvc.perform(post(RECORDS + "/" + differentRecord + "/recognitions/" + image).header(HttpHeaders.AUTHORIZATION, owner))
            .andExpect(status().isNotFound());
        mvc.perform(get(recognition).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data[0].status").value("NONE")).andExpect(jsonPath("$.data[0].available").value(false));
        mvc.perform(post(recognition + "/" + image).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isServiceUnavailable());

        when(mediaText.available("image")).thenReturn(true);
        when(mediaText.available("voice")).thenReturn(true);
        when(mediaText.read(eq("image"), any())).thenReturn("图像提取独有样本 Alpha518");
        when(mediaText.read(eq("voice"), any())).thenThrow(new java.io.IOException("合成失败")).thenReturn("转写独有样本 Beta821");
        mvc.perform(post(recognition + "/" + image).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.status").value("PENDING"));
        mvc.perform(post(recognition + "/" + voice).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk());
        awaitRecognition(recognition, owner, image, "READY");
        awaitRecognition(recognition, owner, voice, "FAILED");
        mvc.perform(post(recognition + "/" + image).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.status").value("READY"));
        mvc.perform(post(recognition + "/" + voice).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk());
        awaitRecognition(recognition, owner, voice, "READY");
        verify(mediaText, times(1)).read(eq("image"), any());
        verify(mediaText, times(2)).read(eq("voice"), any());

        mvc.perform(get(recognition).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data[1].text").value("转写独有样本 Beta821"));
        mvc.perform(get(url).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.version").value(1)).andExpect(jsonPath("$.data.content").value("合成测试原文"));
        mvc.perform(get(RECORDS).param("keyword", "图像提取独有样本").header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items[0].id").value(id));
        mvc.perform(get("/api/v1/search").param("keyword", "Beta821").header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items[0].id").value(id));
        mvc.perform(get(RECORDS).param("keyword", "Beta821").header(HttpHeaders.AUTHORIZATION, bob.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items").isEmpty());

        mvc.perform(put(url).header(HttpHeaders.AUTHORIZATION, owner).header("X-Record-Version", 1).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("content", "合成测试原文", "attachmentIds", List.of(voice))))).andExpect(status().isOk());
        mvc.perform(get(RECORDS).param("keyword", "Alpha518").header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items").isEmpty());
        mvc.perform(post(recognition + "/" + image).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isNotFound());
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM sb_attachment WHERE id=? AND extracted_text IS NOT NULL", Integer.class, image));
        mvc.perform(delete(url).header(HttpHeaders.AUTHORIZATION, owner).header("X-Record-Version", 2)).andExpect(status().isOk());
        mvc.perform(get(recognition).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isNotFound());
        mvc.perform(get(RECORDS).param("keyword", "Beta821").header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items").isEmpty());
    }

    @Test
    void batchIsPrivateAndUsesAllVersionsBeforeMutating() throws Exception {
        var actor=login("local-batch");
        var other=login("local-bob");
        String a=saveText(actor,"批量归档记录 A"), b=saveText(actor,"批量归档记录 B"), outsider=saveText(other,"其他账号记录");
        var when=Instant.now().plusSeconds(3600);
        mvc.perform(put(RECORDS+"/"+a+"/reminder").header(HttpHeaders.AUTHORIZATION,actor.bearer()).header("X-Record-Version",1)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("remindAt",when,"repeat","weekly"))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.reminderRepeat").value("weekly"));
        mvc.perform(postOrganization(actor,"batch",Map.of("action","archive","records",List.of(
            Map.of("id",a,"version",2),Map.of("id",b,"version",2))))).andExpect(status().isConflict());
        mvc.perform(postOrganization(actor,"batch",Map.of("action","trash","records",List.of(
            Map.of("id",a,"version",2),Map.of("id",outsider,"version",1))))).andExpect(status().isNotFound());
        mvc.perform(get(RECORDS+"/"+a).header(HttpHeaders.AUTHORIZATION,actor.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value(0)).andExpect(jsonPath("$.data.version").value(2))
            .andExpect(jsonPath("$.data.reminderRepeat").value("weekly"));
        mvc.perform(postOrganization(actor,"batch",Map.of("action","archive","records",List.of(
            Map.of("id",a,"version",2),Map.of("id",b,"version",1))))).andExpect(status().isOk()).andExpect(jsonPath("$.data.updated").value(2));
        mvc.perform(get(RECORDS+"/"+a).header(HttpHeaders.AUTHORIZATION,actor.bearer()))
            .andExpect(jsonPath("$.data.status").value(2)).andExpect(jsonPath("$.data.remindAt").doesNotExist());
        mvc.perform(postOrganization(actor,"batch",Map.of("action","trash","records",List.of(
            Map.of("id",a,"version",3),Map.of("id",b,"version",2))))).andExpect(status().isOk()).andExpect(jsonPath("$.data.updated").value(2));
        mvc.perform(get("/api/v1/trash/records").header(HttpHeaders.AUTHORIZATION,actor.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.items.length()").value(2));
    }

    @Test
    void duplicateHintsDoNotReadOtherUsersAndRecognizePureMedia() throws Exception {
        var actor=login("local-dups");
        var other=login("local-bob");
        String text="https://example.test/相同收纳", id=saveText(actor,"  " + text + " ");
        saveText(other,text);
        var body=Map.of("content",text,"attachmentIds",List.of());
        mvc.perform(postOrganization(actor,"duplicates",body)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.length()").value(1)).andExpect(jsonPath("$.data[0].id").value(id));
        mvc.perform(delete(RECORDS+"/"+id).header(HttpHeaders.AUTHORIZATION,actor.bearer()).header("X-Record-Version",1))
            .andExpect(status().isOk());
        mvc.perform(postOrganization(actor,"duplicates",body)).andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        var image=new BufferedImage(22,24,BufferedImage.TYPE_INT_RGB);
        var bytes=new ByteArrayOutputStream(); assertTrue(ImageIO.write(image,"png",bytes));
        var file=new MockMultipartFile("file","fixture.png","image/png",bytes.toByteArray());
        var draft=stageRecognitionFile(actor,"image",file);
        var saved=body(create(actor,UUID.randomUUID().toString(),Map.of("content","","sourceType",2,"attachmentIds",List.of(draft)))
            .andExpect(status().isCreated()).andReturn()).required("data").required("id").asText();
        var duplicate=stageRecognitionFile(actor,"image",file);
        var onlyMedia=Map.of("content","","attachmentIds",List.of(duplicate));
        mvc.perform(postOrganization(actor,"duplicates",onlyMedia)).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.length()").value(1)).andExpect(jsonPath("$.data[0].id").value(saved));
        mvc.perform(postOrganization(other,"duplicates",onlyMedia)).andExpect(status().isNotFound());
        create(actor,UUID.randomUUID().toString(),Map.of("content","","sourceType",2,"attachmentIds",List.of(duplicate)))
            .andExpect(status().isCreated());
    }

    @Test
    void recurringReminderReportsNextAndLatestWithoutWritingRecordVersions() throws Exception {
        var actor=login("local-cycle");
        String id=saveText(actor,"站内循环更新"), path=RECORDS+"/"+id;
        var now=Instant.now().truncatedTo(ChronoUnit.MILLIS);
        var first=now.minusSeconds(2*86_400+600);
        jdbc.update("UPDATE sb_record SET remind_at=?,reminder_repeat='daily',reminder_zone='UTC' WHERE id=?",
            LocalDateTime.ofInstant(first,ZoneOffset.UTC),id);
        var item=body(mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,actor.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.version").value(1)).andExpect(jsonPath("$.data.reminderRepeat").value("daily"))
            .andReturn()).required("data");
        assertEquals(first.plusSeconds(2*86_400),Instant.parse(item.required("lastRemindedAt").asText()));
        assertEquals(first.plusSeconds(3*86_400),Instant.parse(item.required("remindAt").asText()));
        mvc.perform(get("/api/v1/reminders").header(HttpHeaders.AUTHORIZATION,actor.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data[0].reminderRepeat").value("daily"));
        mvc.perform(delete(path+"/reminder").header(HttpHeaders.AUTHORIZATION,actor.bearer()).header("X-Record-Version",1))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.remindAt").doesNotExist());
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder postOrganization(Login actor,String action,Object data) throws Exception {
        return post(RECORDS+"/"+action).header(HttpHeaders.AUTHORIZATION,actor.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(data));
    }

    @Test
    void backupRoundTripWithOverFiveHundredRecordsMediaAndIdempotentRestore() throws Exception {
        var source=login("local-backup");
        var target=login("local-restore");
        var unrelated=login("local-bob");
        var before=saveText(target,"原有记录不能被覆盖");
        var tag=body(mvc.perform(post("/api/v1/tags").header(HttpHeaders.AUTHORIZATION,source.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"name\":\"项目备份\"}")).andExpect(status().isOk()).andReturn()).required("data").required("id").textValue();
        mvc.perform(post("/api/v1/tags").header(HttpHeaders.AUTHORIZATION,target.bearer()).contentType(MediaType.APPLICATION_JSON)
            .content("{\"name\":\"项目备份\"}")).andExpect(status().isOk());
        var picture=new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(64,32,BufferedImage.TYPE_INT_RGB),"png",picture);
        var voice=new byte[100];
        voice[0]=(byte)0xff; voice[1]=(byte)0xf3; voice[2]=(byte)0x80; voice[3]=(byte)0xc4;
        String img=stageRecognitionFile(source,"image",new MockMultipartFile("file","fixture.png","image/png",picture.toByteArray()));
        String audio=stageRecognitionFile(source,"voice",new MockMultipartFile("file","fixture.mp3","audio/mpeg",voice));
        // 放在最前一条，后续故意毁掉末尾，验证此前已写入的记录和附件一起回滚。
        String id=body(create(source,UUID.randomUUID().toString(),Map.of("title","测试备份原件","content","备份正文","note","备份备注",
            "attachmentIds",List.of(img,audio),"tagIds",List.of(tag),"recognitionOverride",Map.of("phone","010-12345678")))
            .andExpect(status().isCreated()).andReturn()).required("data").required("id").textValue();
        jdbc.update("UPDATE sb_attachment SET text_status='READY',extracted_text='备份识别文字782' WHERE user_id=? AND id=?",source.id(),img);
        var original=new ArrayList<byte[]>();
        for (String media : List.of(img,audio)) {
            var response=mvc.perform(get("/api/v1/attachments/"+media+"/content").header(HttpHeaders.AUTHORIZATION,source.bearer()))
                .andExpect(status().isOk()).andReturn().getResponse();
            original.add(response.getContentAsByteArray());
        }
        mvc.perform(put(RECORDS+"/"+id+"/favorite").header(HttpHeaders.AUTHORIZATION,source.bearer()).header("X-Record-Version",1)
            .contentType(MediaType.APPLICATION_JSON).content("{\"favorite\":true}")).andExpect(status().isOk());
        mvc.perform(put(RECORDS+"/"+id+"/status").header(HttpHeaders.AUTHORIZATION,source.bearer()).header("X-Record-Version",2)
            .contentType(MediaType.APPLICATION_JSON).content("{\"status\":2}")).andExpect(status().isOk());
        String trashed=saveText(source,"备份中的回收站记录");
        mvc.perform(delete(RECORDS+"/"+trashed).header(HttpHeaders.AUTHORIZATION,source.bearer()).header("X-Record-Version",1))
            .andExpect(status().isOk());
        jdbc.batchUpdate("""
            INSERT INTO sb_record(user_id,title,content,source_type,content_type,zone_id,created_at,updated_at)
            VALUES (?,?,?,0,0,'UTC',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
            """,java.util.stream.IntStream.range(0,503).mapToObj(i->new Object[]{source.id(),"备份样本"+i,"内容"+i}).toList());

        jdbc.update("UPDATE sb_record SET remind_at=UTC_TIMESTAMP(3)+INTERVAL 1 DAY,reminder_repeat='monthly',reminder_zone='UTC' WHERE user_id=? AND title='备份样本0'",source.id());
        String endpoint="/api/v1/backup";
        mvc.perform(get(endpoint)).andExpect(status().isUnauthorized());
        byte[] archive=mvc.perform(get(endpoint).header(HttpHeaders.AUTHORIZATION,source.bearer())).andExpect(status().isOk())
            .andExpect(content().contentType("application/zip")).andExpect(header().string("Cache-Control","no-store"))
            .andReturn().getResponse().getContentAsByteArray();
        var invalid=new ByteArrayOutputStream();
        try (var in=new ZipInputStream(new ByteArrayInputStream(archive)); var out=new ZipOutputStream(invalid)) {
            for (ZipEntry entry;(entry=in.getNextEntry())!=null;) {
                out.putNextEntry(new ZipEntry(entry.getName().equals("complete.json")?"../not-a-manifest.json":entry.getName()));
                in.transferTo(out);
                out.closeEntry();
            }
        }
        var broken=new MockMultipartFile("file","bad.zip","application/zip",invalid.toByteArray());
        mvc.perform(multipart(endpoint+"/restore").file(broken).header(HttpHeaders.AUTHORIZATION,target.bearer()))
            .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.code").value(42210));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM sb_record WHERE user_id=?",Integer.class,target.id()));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM sb_attachment WHERE user_id=?",Integer.class,target.id()));

        var zip=new MockMultipartFile("file","snapbox.zip","application/zip",archive);
        mvc.perform(multipart(endpoint+"/restore").file(zip)).andExpect(status().isUnauthorized());
        mvc.perform(multipart(endpoint+"/restore").file(zip).header(HttpHeaders.AUTHORIZATION,target.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.records").value(505)).andExpect(jsonPath("$.data.attachments").value(2))
            .andExpect(jsonPath("$.data.tagsAdded").value(0)).andExpect(jsonPath("$.data.duplicate").value(false));
        mvc.perform(multipart(endpoint+"/restore").file(zip).header(HttpHeaders.AUTHORIZATION,target.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.duplicate").value(true));
        assertEquals(506,jdbc.queryForObject("SELECT COUNT(*) FROM sb_record WHERE user_id=?",Integer.class,target.id()));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM sb_record WHERE user_id=? AND reminder_repeat='monthly' AND reminder_zone='UTC'",Integer.class,target.id()));
        mvc.perform(get(RECORDS+"/"+before).header(HttpHeaders.AUTHORIZATION,target.bearer()))
            .andExpect(jsonPath("$.data.content").value("原有记录不能被覆盖"));
        mvc.perform(get(RECORDS+"/"+id).header(HttpHeaders.AUTHORIZATION,target.bearer())).andExpect(status().isNotFound());
        long restored=jdbc.queryForObject("SELECT id FROM sb_record WHERE user_id=? AND title='测试备份原件'",Long.class,target.id());
        var detail=body(mvc.perform(get(RECORDS+"/"+restored).header(HttpHeaders.AUTHORIZATION,target.bearer()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value(2)).andExpect(jsonPath("$.data.favorite").value(true))
            .andExpect(jsonPath("$.data.recognitionOverride.phone").value("010-12345678")).andReturn()).required("data");
        assertEquals("备份备注",detail.path("note").asText());
        assertEquals(1,detail.required("tagIds").size());
        for (int i=0;i<2;i++) {
            var file=detail.required("attachments").get(i);
            String path=file.required("path").asText();
            var response=mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,target.bearer())).andExpect(status().isOk()).andReturn().getResponse();
            assertArrayEquals(original.get(i),response.getContentAsByteArray());
            mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION,unrelated.bearer())).andExpect(status().isNotFound());
        }
        mvc.perform(get(RECORDS).header(HttpHeaders.AUTHORIZATION,target.bearer()).param("status","2").param("keyword","备份识别文字782"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.items.length()").value(1));
        mvc.perform(get("/api/v1/trash/records").header(HttpHeaders.AUTHORIZATION,target.bearer())).andExpect(status().isOk())
            .andExpect(jsonPath("$.data.items[0].title").value("备份中的回收站记录"));
    }

    private String stageRecognitionFile(Login user, String kind, MockMultipartFile file) throws Exception {
        var upload = multipart("/api/v1/attachments/upload").file(file).param("uploadKey", UUID.randomUUID().toString()).param("kind", kind);
        if (kind.equals("voice")) upload.param("durationMs", "2000");
        return body(mvc.perform(upload.header(HttpHeaders.AUTHORIZATION, user.bearer())).andExpect(status().isOk()).andReturn())
            .required("data").required("id").textValue();
    }

    private void awaitRecognition(String path, String owner, String id, String expected) throws Exception {
        long stop = System.nanoTime() + TimeUnit.SECONDS.toNanos(12);
        String actual = "";
        do {
            var items = body(mvc.perform(get(path).header(HttpHeaders.AUTHORIZATION, owner)).andExpect(status().isOk()).andReturn()).required("data");
            for (JsonNode item : items) if (id.equals(item.path("attachmentId").asText())) actual = item.path("status").asText();
            if (expected.equals(actual)) return;
            Thread.sleep(100);
        } while (System.nanoTime() < stop);
        assertEquals(expected, actual);
    }

    private String saveText(Login owner, String content) throws Exception {
        return body(create(owner, UUID.randomUUID().toString(), Map.of("content", content))
            .andExpect(status().isCreated()).andReturn()).required("data").required("id").textValue();
    }

    private Login login(String code) throws Exception {
        MvcResult result = mvc.perform(post("/api/v1/auth/wechat").contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("code", code))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.tokenType").value("Bearer"))
            .andExpect(jsonPath("$.data.user.openid").doesNotExist())
            .andExpect(header().doesNotExist("Set-Cookie")).andReturn();
        JsonNode data = body(result).path("data");
        return new Login(data.path("token").textValue(), data.path("user").path("id").textValue());
    }

    private ResultActions create(Login user, String key, Map<String, ?> payload) throws Exception {
        return mvc.perform(post(RECORDS).header(HttpHeaders.AUTHORIZATION, user.bearer()).header("Idempotency-Key", key)
            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(payload)));
    }

    private JsonNode body(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private record Login(String token, String id) {
        String bearer() { return "Bearer " + token; }
    }
}
