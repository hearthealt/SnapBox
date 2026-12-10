package com.snapbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.snapbox.admin.mapper.AdminSessionMapper;
import com.snapbox.admin.mapper.AdminStatsMapper;
import com.snapbox.admin.mapper.AdminStatsMapper.Count;
import com.snapbox.admin.service.AdminAccounts;
import com.snapbox.admin.service.AdminSessions;
import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.config.runtime.RuntimeSecretCipher;
import com.snapbox.config.runtime.WechatCredentials;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.integration.wechat.WechatCodeExchange;
import com.snapbox.integration.wechat.WechatReminderClient;
import com.snapbox.security.SessionTokens;
import com.snapbox.storage.LocalMediaStorage;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;

@EnabledIfEnvironmentVariable(named="SNAPBOX_ADMIN_IT_DB_URL", matches=WebAdminMySqlTest.SAFE_DB)
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
    "server.address=127.0.0.1", "SNAPBOX_ADMIN_ENABLED=true", "SNAPBOX_ADMIN_COOKIE_SECURE=false",
    "SNAPBOX_ADMIN_BOOTSTRAP_USERNAME=fixture-owner", "SNAPBOX_ADMIN_BOOTSTRAP_PASSWORD=fixture-owner-pass-2026",
    "snapbox.wechat-reminders.enabled=false", "snapbox.wechat-reminders.template-id=",
    "snapbox.auth.app-id=wx0000000000000009", "snapbox.auth.app-secret=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
})
class WebAdminMySqlTest {
    static final String SAFE_DB="jdbc:mysql://127\\.0\\.0\\.1:[0-9]{1,5}/snapbox_it_[a-f0-9]+";
    private static final String API="/admin-api/v1";
    private static final String AUTH_COOKIE="SNAPBOX_ADMIN_SESSION";
    private static final String APP="wx0000000000000009";
    private static final String DEPLOYMENT="a".repeat(32);
    private static final String REPLACEMENT="b".repeat(32);
    private static final String INVALID="c".repeat(32);
    private static final String MASTER=Base64.getEncoder().encodeToString("0".repeat(32).getBytes(StandardCharsets.UTF_8));
    private static final String OWNER="fixture-owner", PASSWORD="fixture-owner-pass-2026", VIEWER="fixture-viewer", READ_PASS="fixture-reader-pass-2026";
    private static final String OPENID_PREFIX="synthetic-private-openid-";
    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired AdminStatsMapper stats;
    @Autowired PlatformTransactionManager transactions;
    @Autowired Clock clock;
    @Autowired RuntimeConfigService runtime;
    @Autowired AdminAccounts accounts;
    @Autowired LocalMediaStorage media;
    @MockBean WechatReminderClient verification;
    @MockBean WechatCodeExchange login;
    @MockBean LocalMediaText mediaText;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry props) throws Exception {
        String url=System.getenv("SNAPBOX_ADMIN_IT_DB_URL");
        String user=System.getenv("SNAPBOX_ADMIN_IT_DB_USER"), password=System.getenv("SNAPBOX_ADMIN_IT_DB_PASSWORD");
        assertTrue(url!=null && url.matches(SAFE_DB),"测试只允许连接一次性专用库");
        try (var connection=DriverManager.getConnection(url,user,password); var statement=connection.createStatement();
                var tables=statement.executeQuery("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()")) {
            assertTrue(tables.next());
            assertEquals(0,tables.getInt(1),"必须提供新的空库；测试不会删除任何表");
            var base=Path.of("database");
            if (!base.toFile().isDirectory()) base=Path.of("snapbox-server","database");
            // 后台与小程序测试使用同一份正式全量 SQL。
            var scripts=new ResourceDatabasePopulator(new FileSystemResource(base.resolve("snapbox-v1.sql")));
            scripts.setSqlScriptEncoding("UTF-8");
            scripts.populate(connection);
        }
        props.add("spring.datasource.url",()->url);
        props.add("spring.datasource.username",()->user);
        props.add("spring.datasource.password",()->password);
        props.add("SNAPBOX_RUNTIME_CONFIG_MASTER_KEY",()->MASTER);
        props.add("SNAPBOX_RUNTIME_CONFIG_SCOPE",()->"admin-test");
        props.add("snapbox.media.directory",()->Path.of("target","web-admin-it-"+UUID.randomUUID()).toAbsolutePath().toString());
    }

    @BeforeEach void upstream() {
        when(login.exchange(anyString(),any())).thenAnswer(call -> new WechatCodeExchange.Identity(APP,OPENID_PREFIX+call.getArgument(0)));
        when(verification.verify(any(),nullable(String.class))).thenAnswer(call -> {
            WechatCredentials token=call.getArgument(0);
            boolean passed=token!=null && !INVALID.equals(token.secret());
            return new WechatReminderClient.Verification(passed,call.getArgument(1)!=null,"测试微信检查"+(passed?"通过":"失败"),
                passed?null:40125,clock.instant().toString());
        });
        when(mediaText.available(anyString())).thenReturn(true);
    }

    @Test void adminSessionIsSeparateAndReadonlyRoleCannotPublish() throws Exception {
        Browser visitor=new Browser();
        var me=visitor.get(API+"/auth/me");
        assertEquals(401,me.statusCode());
        assertEquals(401,visitor.get(API+"/users/1/avatar").statusCode());
        assertTrue(me.headers().firstValue("X-Request-Id").isPresent());
        assertEquals("no-store",me.headers().firstValue("Cache-Control").orElseThrow());
        assertEquals(403,visitor.post(API+"/auth/login",Map.of("username",OWNER,"password",PASSWORD),false).statusCode());
        db.update("INSERT INTO sb_admin_account(username,password_hash,role,created_at) VALUES (?,?,'VIEWER',UTC_TIMESTAMP(3))",
            VIEWER,new BCryptPasswordEncoder(12).encode(READ_PASS));
        var reader=new Browser(); reader.signIn(VIEWER,READ_PASS);
        assertEquals("VIEWER",data(reader.get(API+"/auth/me")).path("role").asText());
        assertEquals(403,reader.get(API+"/users/1/avatar").statusCode());
        assertEquals(403,reader.get(API+"/users?nickname=fixture").statusCode());
        var settings=data(reader.get(API+"/settings"));
        assertEquals(403,reader.post(API+"/settings/publish",Map.of("expectedVersion",settings.path("version").asText(),
            "settings",settings.path("settings"),"password",READ_PASS),true).statusCode());
        assertEquals(401,reader.get("/api/v1/user/profile").statusCode());
        assertEquals(401,visitor.get(API+"/overview","Bearer synthetic-mini-token").statusCode());
        assertEquals(200,reader.post(API+"/auth/logout",Map.of(),true).statusCode());
        assertEquals(401,reader.get(API+"/audit").statusCode());
        if (new ClassPathResource("static/index.html").exists()) {
            for (String page:List.of("/","/settings","/users","/storage","/records")) {
                var shell=visitor.get(page);
                assertEquals(200,shell.statusCode(),page);
                assertTrue(shell.headers().firstValue("Content-Security-Policy").orElseThrow().contains("media-src 'self'"));
                assertTrue(shell.body().contains("id=\"root\""));
            }
        }
        assertEquals(404,visitor.get("/assets/missing-fixture.js").statusCode());
        assertEquals(404,visitor.get(API+"/not-an-endpoint").statusCode());
    }

    @Test void adminSessionUsesOnlyPersistentCookieAndExpiresOrRevokes() throws Exception {
        Browser browser=new Browser(); browser.signIn(OWNER,PASSWORD);
        String token=browser.sessionCookie().getValue();
        // 新实例没有任何 Servlet 会话，仍能从 MySQL 查到未到期的管理会话。
        var restarted=new AdminSessions(new AdminSessionMapper(db),accounts,runtime,clock);
        assertEquals(OWNER,restarted.active(token).username());
        var cookieOnly=browser.withSessionCookie();
        assertEquals(OWNER,data(cookieOnly.get(API+"/auth/me")).path("username").asText());
        assertEquals(browser.csrf,data(cookieOnly.get(API+"/auth/csrf")).path("csrfToken").asText());
        assertEquals(403,cookieOnly.post(API+"/auth/logout",Map.of(),false).statusCode());
        assertEquals(200,cookieOnly.post(API+"/auth/logout",Map.of(),true).statusCode());
        assertEquals(401,browser.get(API+"/auth/me").statusCode());
        assertNull(restarted.active(token));

        Browser expiring=new Browser(); expiring.signIn(OWNER,PASSWORD);
        byte[] digest=SessionTokens.digest(expiring.sessionCookie().getValue());
        assertEquals(1,db.update("UPDATE sb_admin_session SET expires_at=created_at WHERE token_digest=?",digest));
        assertEquals(401,expiring.get(API+"/auth/me").statusCode());
        assertEquals(401,expiring.post(API+"/auth/logout",Map.of(),true).statusCode());
        assertNull(restarted.active(expiring.sessionCookie().getValue()));
    }

    @Test
    void overviewUsageDeduplicatesOwnersAcrossBeijingDaysAndMatchesTrend() {
        LocalDateTime start=LocalDateTime.of(2025,1,1,16,0), stop=start.plusDays(2);
        try {
            for (String key:List.of("same-owner","other-owner")) {
                db.update("""
                    INSERT INTO sb_user(app_id,openid,created_at,updated_at,last_login_at)
                    VALUES ('fixture-overview',?,?,?,?)
                    """,key,start,start,start);
            }
            long first=db.queryForObject("SELECT id FROM sb_user WHERE app_id='fixture-overview' AND openid='same-owner'",Long.class);
            long other=db.queryForObject("SELECT id FROM sb_user WHERE app_id='fixture-overview' AND openid='other-owner'",Long.class);
            usageRecord(first,0,start.minusSeconds(1),null);
            usageRecord(first,0,start,null);
            // 已移到回收站的记录仍算当期新增；与新增趋势的口径一致。
            usageRecord(first,1,start.plusDays(1),stop);
            usageRecord(other,2,stop.minusSeconds(1),null);
            usageRecord(other,0,stop,null);

            var usage=stats.recordUsage(start,stop);
            assertEquals(2,usage.savingUsers());
            assertEquals(Set.of(new Count("2025-01-02",1),new Count("2025-01-03",2)),Set.copyOf(usage.days()));
            assertEquals(List.of(new Count("text",1),new Count("image",1),new Count("voice",1)),usage.sources());
            var empty=stats.recordUsage(stop.plusDays(1),stop.plusDays(2));
            assertEquals(0,empty.savingUsers());
            assertTrue(empty.days().isEmpty());
            assertEquals(List.of(new Count("text",0),new Count("image",0),new Count("voice",0)),empty.sources());
        } finally {
            db.update("DELETE r FROM sb_record r JOIN sb_user u ON u.id=r.user_id WHERE u.app_id='fixture-overview'");
            db.update("DELETE FROM sb_user WHERE app_id='fixture-overview'");
        }
    }

    private void usageRecord(long owner,int source,LocalDateTime created,LocalDateTime deleted) {
        db.update("""
            INSERT INTO sb_record(user_id,title,source_type,zone_id,created_at,updated_at,deleted_at)
            VALUES (?,'仅供汇总的合成内容',?,'Asia/Shanghai',?,?,?)
            """,owner,source,created,created,deleted);
    }

    @Test void originalContentAndAttachmentsAreRestrictedToTheUserAndOwner() throws Exception {
        var mini=new Browser();
        String codeA="collection-fixture-a", codeB="collection-fixture-b";
        var first=data(mini.post("/api/v1/auth/wechat",Map.of("code",codeA),false));
        var second=data(mini.post("/api/v1/auth/wechat",Map.of("code",codeB),false));
        long firstUser=first.path("user").path("id").asLong(), secondUser=second.path("user").path("id").asLong();
        String a="Bearer "+first.path("token").asText(), b="Bearer "+second.path("token").asText();
        try {
            String image=data(mini.upload(a)).path("id").asText();
            String marker="合成收纳明细验收", content="第一份私人原文：含 25% 标记", note="只在详情返回的备注";
            String firstId=fixtureRecord(mini,a,Map.of("title",marker+"·图片","content",content,"note",note,
                "sourceType",1,"zoneId","Asia/Shanghai","attachmentIds",List.of(image)));
            String secondId=fixtureRecord(mini,b,Map.of("title",marker+"·录音","content","第二份私人原文","sourceType",0,"zoneId","Asia/Shanghai"));
            long id=Long.parseLong(firstId), otherId=Long.parseLong(secondId), imageId=Long.parseLong(image);
            var start=LocalDateTime.of(2025,6,1,16,0); // 北京时间次日 00:00
            db.update("UPDATE sb_user SET nickname='附件测试用户甲' WHERE id=?",firstUser);
            db.update("UPDATE sb_record SET created_at=?,recognized_data=?,recognition_override=?,is_favorite=TRUE WHERE id=?",
                start,"{\"phone\":\"01012345678\"}","{\"phone\":\"01087654321\"}",id);
            db.update("UPDATE sb_record SET created_at=?,status=2,source_type=2 WHERE id=?",start.minusNanos(1_000_000),otherId);
            db.update("INSERT INTO sb_tag(user_id,name) VALUES (?,'纸质票据')",firstUser);
            db.update("INSERT INTO sb_record_tag(user_id,record_id,tag_id) SELECT user_id,?,id FROM sb_tag WHERE user_id=?",id,firstUser);
            db.update("UPDATE sb_attachment SET text_status='READY',extracted_text='票据合成 OCR' WHERE id=?",imageId);
            String imageKey=db.queryForObject("SELECT stored_path FROM sb_attachment WHERE id=?",String.class,imageId);
            String voiceKey=media.key("audio","mp3",clock.instant());
            // 只验证字节流和 Range；不调用录音引擎，浏览器的解码另测。
            byte[] voice={73,68,51,0,1,2,3,4,5,6};
            media.write(voiceKey,voice);
            db.update("""
                INSERT INTO sb_attachment(user_id,record_id,upload_key,digest,kind,stored_path,mime_type,size_bytes,
                    duration_ms,status,created_at,text_status,extracted_text)
                VALUES (?,?,?,UNHEX(SHA2(?,256)),'voice',?,'audio/mpeg',?,1400,'BOUND',?,'READY','合成录音转写')
                """,secondUser,otherId,UUID.randomUUID().toString(),voiceKey,voiceKey,voice.length,start);
            String voiceId=db.queryForObject("SELECT CAST(id AS CHAR) FROM sb_attachment WHERE stored_path=?",String.class,voiceKey);

            String search=API+"/records/search", detail=API+"/records/"+firstId, other=API+"/records/"+secondId;
            String original=detail+"/attachments/"+image+"/content", thumb=original+"?variant=thumb";
            String audio=other+"/attachments/"+voiceId+"/content";
            String personal="/api/v1/records/"+firstId, personalImage="/api/v1/attachments/"+image+"/content";
            var visitor=new Browser();
            assertEquals(401,visitor.post(search,Map.of(),false).statusCode());
            assertEquals(401,visitor.get(detail).statusCode());
            assertEquals(401,visitor.get(thumb).statusCode());
            assertEquals(401,mini.get(detail,a).statusCode());
            assertEquals(401,mini.binary(original,a,null).statusCode());
            assertEquals(200,mini.get(personal,a).statusCode());
            assertEquals(404,mini.get(personal,b).statusCode());
            assertEquals(404,mini.binary(personalImage,b,null).statusCode());

            String viewerName="fixture-collection-viewer";
            db.update("INSERT INTO sb_admin_account(username,password_hash,role,created_at) VALUES (?,?,'VIEWER',UTC_TIMESTAMP(3))",
                viewerName,new BCryptPasswordEncoder(12).encode(READ_PASS));
            var viewer=new Browser(); viewer.signIn(viewerName,READ_PASS);
            assertEquals(403,viewer.post(search,Map.of("keyword",content),true).statusCode());
            assertEquals(403,viewer.get(detail).statusCode());
            assertEquals(403,viewer.binary(original,null,null).statusCode());
            assertEquals(403,viewer.binary(thumb,null,null).statusCode());
            assertEquals(403,viewer.binary(audio,null,"bytes=2-5").statusCode());
            assertEquals(200,viewer.get(API+"/overview").statusCode());

            var admin=new Browser(); admin.signIn(OWNER,PASSWORD);
            assertEquals(401,admin.get(personal).statusCode());
            assertEquals(403,admin.post(search,Map.of(),false).statusCode());
            assertEquals(400,admin.post(search,Map.of("page",0),true).statusCode());
            assertEquals(400,admin.post(search,Map.of("from","2025-06-03","to","2025-06-02"),true).statusCode());
            var listResponse=admin.post(search,Map.of("keyword",marker,"size",1),true);
            var list=data(listResponse);
            assertEquals(2,list.path("total").asInt());
            assertEquals(firstId,list.path("items").get(0).path("id").asText());
            assertEquals(secondId,data(admin.post(search,Map.of("keyword",marker,"size",1,"page",2),true)).path("items").get(0).path("id").asText());
            assertFalse(listResponse.body().contains(content) || listResponse.body().contains(OPENID_PREFIX));
            var filtered=data(admin.post(search,Map.of("keyword","%","source","image","status","ACTIVE",
                "from","2025-06-02","to","2025-06-02"),true));
            assertEquals(1,filtered.path("total").asInt());
            assertEquals(firstId,filtered.path("items").get(0).path("id").asText());
            assertEquals(1,data(admin.post(search,Map.of("keyword","测试用户甲"),true)).path("total").asInt());
            assertEquals(0,data(admin.post(search,Map.of("keyword",marker,"from","2025-06-02","source","voice"),true)).path("total").asInt());

            var response=admin.get(detail);
            var record=data(response);
            assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());
            assertEquals(content,record.path("content").asText());
            assertEquals(note,record.path("note").asText());
            assertEquals("01012345678",record.at("/recognizedData/phone").asText());
            assertEquals("01087654321",record.at("/recognitionOverride/phone").asText());
            assertEquals("纸质票据",record.at("/tags/0").asText());
            assertEquals("票据合成 OCR",record.at("/attachments/0/extractedText").asText());
            assertTrue(record.at("/attachments/0/hasThumbnail").asBoolean());
            assertFalse(response.body().contains(imageKey) || response.body().contains(OPENID_PREFIX));
            var voiceDetail=admin.get(other);
            assertEquals("合成录音转写",data(voiceDetail).at("/attachments/0/extractedText").asText());
            assertFalse(voiceDetail.body().contains(voiceKey));

            var originalFile=admin.binary(original,null,null);
            assertEquals(200,originalFile.statusCode());
            assertEquals("no-store",originalFile.headers().firstValue("Cache-Control").orElseThrow());
            assertEquals("same-origin",originalFile.headers().firstValue("Cross-Origin-Resource-Policy").orElseThrow());
            assertArrayEquals(mini.binary(personalImage,a,null).body(),originalFile.body());
            var thumbnail=admin.binary(thumb,null,null);
            assertEquals(200,thumbnail.statusCode());
            assertArrayEquals(mini.binary(personalImage+"?variant=thumb",a,null).body(),thumbnail.body());
            var range=admin.binary(audio,null,"bytes=2-5");
            assertEquals(206,range.statusCode());
            assertEquals("bytes 2-5/10",range.headers().firstValue("Content-Range").orElseThrow());
            assertEquals("audio/mpeg",range.headers().firstValue("Content-Type").orElseThrow());
            assertArrayEquals(new byte[]{51,0,1,2},range.body());
            assertEquals(404,admin.get(other+"/attachments/"+image+"/content").statusCode());
            assertEquals(404,admin.get(audio+"?variant=thumb").statusCode());

            var now=LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
            db.update("UPDATE sb_record SET deleted_at=?,purge_after=? WHERE id=?",now,now.plusDays(30),id);
            assertEquals("TRASH",data(admin.get(detail)).at("/record/status").asText());
            assertEquals(200,admin.binary(original,null,null).statusCode());
            db.update("UPDATE sb_record SET purge_requested_at=? WHERE id=?",now,id);
            assertEquals(404,admin.get(detail).statusCode());
            assertEquals(404,admin.binary(original,null,null).statusCode());
            assertEquals(0,data(admin.post(search,Map.of("keyword",marker,"status","TRASH"),true)).path("total").asInt());
            db.update("UPDATE sb_record SET purge_requested_at=NULL,purge_after=? WHERE id=?",now.minusSeconds(1),id);
            assertEquals(404,admin.get(detail).statusCode());
            assertEquals(404,admin.binary(thumb,null,null).statusCode());

            for (String summary:List.of("/overview?days=7","/storage","/operations","/users")) {
                String body=admin.get(API+summary).body();
                assertFalse(body.contains(content) || body.contains(marker) || body.contains(imageKey) || body.contains(voiceKey));
            }
            for (String action:List.of("VIEW_RECORDS","VIEW_RECORD","VIEW_ATTACHMENT")) {
                var audit=admin.get(API+"/audit?action="+action);
                assertTrue(data(audit).path("total").asInt()>0);
                assertFalse(audit.body().contains(content) || audit.body().contains(marker) || audit.body().contains(imageKey));
                assertFalse(audit.body().contains("附件测试用户甲"));
            }
            assertEquals(200,admin.post(API+"/auth/logout",Map.of(),true).statusCode());
            assertEquals(401,admin.binary(audio,null,"bytes=2-5").statusCode());
        } finally {
            // 真实注销接口回收本用例的合成记录；不影响同库的其它用例或业务数据。
            try { assertTrue(data(mini.write("/api/v1/user/deletion",Map.of("code",codeA),a,null)).path("deleted").asBoolean()); }
            finally { assertTrue(data(mini.write("/api/v1/user/deletion",Map.of("code",codeB),b,null)).path("deleted").asBoolean()); }
        }
    }

    private String fixtureRecord(Browser mini,String bearer,Map<String,?> fields) throws Exception {
        var response=mini.write("/api/v1/records",fields,bearer,UUID.randomUUID().toString());
        assertEquals(201,response.statusCode());
        return json.readTree(response.body()).at("/data/id").asText();
    }

    @Test void versionedPublicationChangesMiniappWithoutLeakingCredentialsOrDroppingSessions() throws Exception {
        Browser mini=new Browser();
        var first=data(mini.post("/api/v1/auth/wechat",Map.of("code","existing"),false));
        String userId=first.path("user").path("id").asText();
        String bearer="Bearer "+first.path("token").asText();
        assertFalse(userId.isBlank());
        assertEquals(200,mini.get("/api/v1/user/profile",bearer).statusCode());
        String attachment=data(mini.upload(bearer)).path("id").asText();
        String privateTitle="合成私人正文不可出现在管理 API";
        var created=mini.write("/api/v1/records",Map.of("title",privateTitle,"content",privateTitle,
            "sourceType",1,"zoneId","Asia/Shanghai","attachmentIds",List.of(attachment)),bearer,UUID.randomUUID().toString());
        assertEquals(201,created.statusCode());
        String record=json.readTree(created.body()).path("data").path("id").asText();
        Browser admin=new Browser(); admin.signIn(OWNER,PASSWORD);
        var overviewResponse=admin.get(API+"/overview?days=7");
        assertFalse(overviewResponse.body().contains(privateTitle));
        var overview=data(overviewResponse);
        assertEquals(7,overview.path("days").size());
        assertTrue(overview.path("users").asInt()>=1);
        assertTrue(overview.path("newUsers").asInt()>=1);
        assertEquals(1,overview.path("images").asInt());
        assertEquals(1,overview.path("records").asInt());
        assertEquals(1,overview.path("newRecords").asInt());
        var activity=overview.path("activity");
        assertEquals(1,activity.path("savingUsers").asInt());
        assertEquals(List.of(0,1,0),json.convertValue(activity.path("sources").findValues("count"),
            new com.fasterxml.jackson.core.type.TypeReference<List<Integer>>() {}));
        assertEquals("image",activity.path("sources").get(1).path("label").asText());
        String avatarUrl=API+"/users/"+userId+"/avatar";
        assertEquals(404,admin.get(avatarUrl).statusCode());
        // 用一次性测试库和媒体目录验证头像读取，不依赖微信或外部文件。
        var picture=new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(16,16,BufferedImage.TYPE_INT_RGB),"jpg",picture));
        byte[] expectedAvatar=picture.toByteArray();
        String key=media.key("avatars","jpg",clock.instant());
        media.write(key,expectedAvatar);
        String nickname="测试收纳用户";
        assertEquals(1,db.update("UPDATE sb_user SET nickname=?,avatar_path=? WHERE id=?",nickname,key,Long.parseLong(userId)));
        var users=admin.get(API+"/users?id="+userId+"&status=ACTIVE");
        var directory=data(users);
        assertEquals(1,directory.path("total").asInt());
        var listed=directory.path("items").get(0);
        assertEquals(userId,listed.path("id").asText());
        assertEquals(nickname,listed.path("nickname").asText());
        assertTrue(listed.path("hasAvatar").asBoolean());
        assertFalse(users.body().contains(OPENID_PREFIX));
        assertFalse(users.body().contains("avatarPath"));
        assertFalse(users.body().contains(key));
        assertFalse(users.body().contains(privateTitle));
        assertEquals(1,listed.path("records").asInt());
        String byNickname=API+"/users?nickname="+URLEncoder.encode("  试收纳  ",StandardCharsets.UTF_8);
        var matches=data(admin.get(byNickname+"&status=ACTIVE&size=1"));
        assertEquals(1,matches.path("total").asInt());
        assertEquals(userId,matches.path("items").get(0).path("id").asText());
        assertEquals(0,data(admin.get(byNickname+"&status=LOCKED")).path("total").asInt());
        assertEquals(0,data(admin.get(API+"/users?nickname=%25&id="+userId)).path("total").asInt());
        assertEquals(400,admin.get(API+"/users?nickname="+"a".repeat(101)).statusCode());
        var avatar=admin.getImage(avatarUrl);
        assertEquals(200,avatar.statusCode());
        assertEquals("image/jpeg",avatar.headers().firstValue("Content-Type").orElseThrow());
        assertEquals("no-store",avatar.headers().firstValue("Cache-Control").orElseThrow());
        assertArrayEquals(expectedAvatar,avatar.body());
        var storage=admin.get(API+"/storage?days=30");
        assertEquals("image",data(storage).path("media").get(0).path("kind").asText());
        assertFalse(storage.body().contains(privateTitle));
        assertTrue(data(admin.get(API+"/operations")).path("dbUp").asBoolean());
        assertEquals(400,admin.get(API+"/users?page=0").statusCode());

        JsonNode initial=data(admin.get(API+"/settings"));
        assertEquals("DEPLOYMENT",initial.path("source").asText());
        ObjectNode draft=((ObjectNode)initial.path("settings")).deepCopy();
        assertEquals(7,draft.path("miniappSessionDays").asInt());
        assertEquals(8,draft.path("adminSessionHours").asInt());
        byte[] firstAppDigest=SessionTokens.digest(first.path("token").asText());
        byte[] firstAdminDigest=SessionTokens.digest(admin.sessionCookie().getValue());
        assertEquals(168,sessionHours("sb_session",firstAppDigest));
        assertEquals(8,sessionHours("sb_admin_session",firstAdminDigest));
        draft.put("miniappSessionDays",3); draft.put("adminSessionHours",12);
        draft.put("registrationEnabled",false); draft.put("uploadsEnabled",false); draft.put("ocrEnabled",false);
        var rejected=admin.post(API+"/settings/publish",publish("0",draft,INVALID),true);
        assertEquals(422,rejected.statusCode());
        assertFalse(rejected.body().contains(INVALID));
        assertEquals("0",data(admin.get(API+"/settings")).path("version").asText());
        var checked=admin.post(API+"/settings/wechat/verify",Map.of("appId",APP,"appSecret",REPLACEMENT,"password",PASSWORD),true);
        assertTrue(data(checked).path("passed").asBoolean());
        assertFalse(checked.body().contains(REPLACEMENT));
        var saved=admin.post(API+"/settings/publish",publish("0",draft,REPLACEMENT),true);
        String version=data(saved).path("version").asText();
        assertNotEquals("0",version);
        assertFalse(saved.body().contains(REPLACEMENT));
        assertEquals(409,admin.post(API+"/settings/publish",publish("0",draft,""),true).statusCode());
        assertEquals(403,mini.post("/api/v1/auth/wechat",Map.of("code","unregistered"),false).statusCode());
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM sb_user WHERE openid=?",Integer.class,OPENID_PREFIX+"unregistered"));
        var signedAgain=data(mini.post("/api/v1/auth/wechat",Map.of("code","existing"),false));
        byte[] secondAppDigest=SessionTokens.digest(signedAgain.path("token").asText());
        assertEquals(72,sessionHours("sb_session",secondAppDigest));
        assertEquals(168,sessionHours("sb_session",firstAppDigest));
        Browser adminAfterPublish=new Browser(); adminAfterPublish.signIn(OWNER,PASSWORD);
        assertEquals(12,sessionHours("sb_admin_session",SessionTokens.digest(adminAfterPublish.sessionCookie().getValue())));
        assertEquals(8,sessionHours("sb_admin_session",firstAdminDigest));
        assertEquals(503,mini.upload(bearer).statusCode());
        assertEquals(200,mini.get("/api/v1/attachments/"+attachment+"/content",bearer).statusCode());
        var ocrPaused=mini.write("/api/v1/records/"+record+"/recognitions/"+attachment,Map.of(),bearer,null);
        assertEquals(503,ocrPaused.statusCode());
        assertEquals(50302,json.readTree(ocrPaused.body()).path("code").asInt());
        assertFalse(new String(db.queryForObject("SELECT sealed FROM sb_runtime_secret",byte[].class),StandardCharsets.UTF_8).contains(REPLACEMENT));
        assertEquals("0",initial.path("version").asText());

        draft.put("loginEnabled",false);
        // 旧版发布请求没有新字段，也不覆盖已经发布的会话时长。
        draft.remove(List.of("miniappSessionDays","adminSessionHours"));
        var paused=data(admin.post(API+"/settings/publish",publish(version,draft,""),true));
        String pausedVersion=paused.path("version").asText();
        assertEquals(3,paused.path("settings").path("miniappSessionDays").asInt());
        assertEquals(12,paused.path("settings").path("adminSessionHours").asInt());
        assertEquals(503,mini.post("/api/v1/auth/wechat",Map.of("code","existing"),false).statusCode());
        assertEquals(200,mini.get("/api/v1/user/profile",bearer).statusCode());
        // 重建快照服务模拟重启；失去密钥后不得回退到部署 AppSecret。
        var restarted=new RuntimeConfigService(db,json,new RuntimeSecretCipher(MASTER,"admin-test"),transactions,clock,APP,DEPLOYMENT,false,"",300);
        assertEquals(REPLACEMENT,restarted.current().credential().secret());
        assertFalse(restarted.current().settings().loginEnabled());
        var lostKey=new RuntimeConfigService(db,json,new RuntimeSecretCipher("","admin-test"),transactions,clock,APP,DEPLOYMENT,false,"",300);
        assertTrue(lostKey.current().credentialError());
        assertNull(lostKey.current().credential());

        var restored=admin.post(API+"/settings/rollback",Map.of("expectedVersion",pausedVersion,"version",version,"password",PASSWORD),true);
        assertTrue(data(restored).path("settings").path("loginEnabled").asBoolean());
        assertEquals(REPLACEMENT,runtime.current().credential().secret());
        assertTrue(data(mini.write("/api/v1/user/deletion",Map.of("code","existing"),bearer,null)).path("deleted").asBoolean());
        var history=admin.get(API+"/settings/history");
        assertEquals(3,data(history).size());
        assertFalse(history.body().contains(REPLACEMENT));
        assertFalse(history.body().contains("appSecret"));
        var audit=admin.get(API+"/audit?action=PUBLISH_CONFIG");
        assertTrue(data(audit).path("total").asInt()>=3);
        assertFalse(audit.body().contains(REPLACEMENT));
        assertFalse(audit.body().contains(PASSWORD));
        assertEquals(3,db.queryForObject("SELECT COUNT(*) FROM sb_admin_audit WHERE outcome='SUCCESS' AND config_version IS NOT NULL",Integer.class));
    }

    private int sessionHours(String table,byte[] digest) {
        return db.queryForObject("SELECT TIMESTAMPDIFF(HOUR,created_at,expires_at) FROM "+table+" WHERE token_digest=?",Integer.class,digest);
    }

    private Map<String,Object> publish(String version,JsonNode settings,String secret) {
        return Map.of("expectedVersion",version,"settings",settings,"appId",APP,"appSecret",secret,"password",PASSWORD);
    }
    private JsonNode data(HttpResponse<String> response) throws Exception {
        assertEquals(200,response.statusCode(),()->"意外状态码 "+response.statusCode()+" requestId="+response.headers().firstValue("X-Request-Id").orElse("none"));
        var value=json.readTree(response.body());
        assertEquals(0,value.path("code").asInt(-1));
        return value.path("data");
    }
    private class Browser {
        private final CookieManager cookies=new CookieManager(null,CookiePolicy.ACCEPT_ALL);
        private final HttpClient http=HttpClient.newBuilder().cookieHandler(cookies).connectTimeout(Duration.ofSeconds(3)).build();
        private String csrf;
        void signIn(String user,String password) throws Exception {
            var before=get(API+"/auth/csrf");
            csrf=data(before).path("csrfToken").asText();
            var cookie=before.headers().firstValue("Set-Cookie").orElseThrow();
            assertTrue(cookie.startsWith("SNAPBOX_ADMIN_CSRF="));
            assertTrue(cookie.contains("HttpOnly"));
            assertTrue(cookie.contains("Path=/admin-api"));
            assertTrue(cookie.contains("SameSite=Strict"));
            var after=post(API+"/auth/login",Map.of("username",user,"password",password),true);
            String next=data(after).path("csrfToken").asText();
            assertNotEquals(csrf,next);
            var issued=after.headers().allValues("Set-Cookie").stream().filter(header->header.startsWith(AUTH_COOKIE+"=")).findFirst().orElseThrow();
            assertTrue(issued.contains("HttpOnly") && issued.contains("Path=/admin-api") && issued.contains("SameSite=Strict"));
            assertTrue(issued.contains("Max-Age="));
            assertFalse(after.body().contains(sessionCookie().getValue()));
            csrf=next;
        }
        HttpCookie sessionCookie() {
            return cookies.getCookieStore().getCookies().stream().filter(cookie->AUTH_COOKIE.equals(cookie.getName())).findFirst().orElseThrow();
        }
        Browser withSessionCookie() {
            Browser resumed=new Browser();
            resumed.cookies.getCookieStore().add(URI.create("http://127.0.0.1:"+port),(HttpCookie)sessionCookie().clone());
            resumed.csrf=csrf;
            return resumed;
        }
        HttpResponse<String> get(String url) throws Exception { return get(url,null); }
        HttpResponse<String> get(String url,String bearer) throws Exception {
            var request=builder(url).GET();
            if (bearer!=null) request.header("Authorization",bearer);
            return http.send(request.build(),HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }
        HttpResponse<byte[]> getImage(String url) throws Exception {
            var request=builder(url).header("Accept","image/jpeg, */*;q=0.8").GET().build();
            return http.send(request,HttpResponse.BodyHandlers.ofByteArray());
        }
        HttpResponse<byte[]> binary(String url,String bearer,String range) throws Exception {
            var request=builder(url).GET();
            if (bearer!=null) request.header("Authorization",bearer);
            if (range!=null) request.header("Range",range);
            return http.send(request.build(),HttpResponse.BodyHandlers.ofByteArray());
        }
        HttpResponse<String> post(String url,Map<String,?> body,boolean checked) throws Exception {
            var request=builder(url).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
            if (checked) request.header("X-CSRF-Token",csrf);
            return http.send(request.build(),HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }
        HttpResponse<String> write(String url,Map<String,?> body,String bearer,String idempotency) throws Exception {
            var request=builder(url).header("Content-Type","application/json").header("Authorization",bearer)
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
            if (idempotency!=null) request.header("Idempotency-Key",idempotency);
            return http.send(request.build(),HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }
        HttpResponse<String> upload(String bearer) throws Exception {
            String boundary="snapbox-fixture-"+UUID.randomUUID();
            var bytes=new java.io.ByteArrayOutputStream();
            bytes.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"fixture.png\"\r\n"
                +"Content-Type: image/png\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(16,16,java.awt.image.BufferedImage.TYPE_INT_RGB),"png",bytes);
            bytes.write(("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.US_ASCII));
            var request=builder("/api/v1/attachments/upload?kind=image&uploadKey="+UUID.randomUUID())
                .header("Content-Type","multipart/form-data; boundary="+boundary).header("Authorization",bearer)
                .POST(HttpRequest.BodyPublishers.ofByteArray(bytes.toByteArray()));
            return http.send(request.build(),HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }
        private HttpRequest.Builder builder(String url) {
            return HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+url)).timeout(Duration.ofSeconds(10));
        }
    }
}
