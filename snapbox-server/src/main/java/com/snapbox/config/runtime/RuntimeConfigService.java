package com.snapbox.config.runtime;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.exception.ApiProblem;
import java.security.GeneralSecurityException;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class RuntimeConfigService {
    private static final Logger log=LoggerFactory.getLogger(RuntimeConfigService.class);
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final RuntimeSecretCipher cipher;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final Snapshot legacy;
    private volatile Snapshot active;
    private volatile boolean initialized;
    private volatile boolean storeReady;
    private volatile String lastReadError;

    public record Snapshot(long version, RuntimeSettings settings, String appId, @JsonIgnore WechatCredentials credential,
            boolean credentialError, boolean readable) {}
    public record Revision(String version, RuntimeSettings settings, String operator, String changedAt) {}

    public RuntimeConfigService(JdbcTemplate db, ObjectMapper json, RuntimeSecretCipher cipher,
            PlatformTransactionManager manager, Clock clock, @Value("${snapbox.auth.app-id:}") String appId,
            @Value("${snapbox.auth.app-secret:}") String secret,
            @Value("${snapbox.wechat-reminders.enabled:false}") boolean reminders,
            @Value("${snapbox.wechat-reminders.template-id:}") String template,
            @Value("${SNAPBOX_HTTP_SLOW_MS:300}") long slow) {
        this.db=db; this.json=json; this.cipher=cipher; this.tx=new TransactionTemplate(manager); this.clock=clock;
        var credential=WechatCredentials.of(appId,secret,0);
        if ((!appId.isBlank() || !secret.isBlank()) && credential==null) {
            log.warn("部署微信凭据为空或格式不合法；可在管理后台补齐");
        }
        String templateId=template.matches("[A-Za-z0-9_-]{0,128}")?template:"";
        var settings=new RuntimeSettings(true,true,reminders && !templateId.isBlank() && credential!=null,templateId,
            true,true,true,10,2,(int)Math.max(0,Math.min(60_000,slow)),
            RuntimeSettings.DEFAULT_MINIAPP_SESSION_DAYS,RuntimeSettings.DEFAULT_ADMIN_SESSION_HOURS);
        legacy=new Snapshot(0,settings,WechatCredentials.validAppId(appId)?appId:"",credential,false,true);
        active=legacy;
    }

    public Snapshot current() {
        if (!initialized) refresh();
        return active;
    }
    public int slowMs() { return active.settings().slowMs(); }
    public boolean keyReady() { return cipher.ready(); }
    public boolean storeReady() { current(); return storeReady; }

    @Scheduled(initialDelay=20_000,fixedDelay=15_000)
    public synchronized void refresh() {
        try {
            var found=db.query("""
                SELECT c.active_version, r.settings_json, s.app_id, s.credential_version, s.key_id, s.nonce, s.sealed
                  FROM sb_runtime_config c LEFT JOIN sb_runtime_config_revision r ON c.active_version=r.id
                  LEFT JOIN sb_runtime_secret s ON c.id=s.id WHERE c.id=1
                """, (row,n) -> {
                    long version=row.getLong(1);
                    if (version==0L) return legacy;
                    String appId=row.getString(3);
                    WechatCredentials credential=null;
                    boolean bad=false;
                    if (appId!=null) {
                        try { credential=cipher.open(appId,row.getLong(4),row.getString(5),row.getBytes(6),row.getBytes(7)); }
                        catch (GeneralSecurityException e) { bad=true; }
                    }
                    return new Snapshot(version,decode(row.getString(2)),appId==null?"":appId,credential,bad,true);
                });
            if (found.size()!=1) throw new IllegalStateException("运行配置指针缺失");
            activate(found.getFirst());
            storeReady=true;
            lastReadError=null;
        } catch (DataAccessException e) {
            storeReady=false;
            // 没有运行配置表的旧库仍用部署参数；异常或已读到数据库版本时不回退到 .env。
            boolean missing=e.getMostSpecificCause() instanceof SQLException sql && sql.getErrorCode()==1146;
            if (missing && active.version()==0) active=legacy;
            else readFailure(e);
        } catch (RuntimeException e) {
            storeReady=false;
            readFailure(e);
        } finally { initialized=true; }
    }

    private void readFailure(RuntimeException e) {
        var prior=active;
        active=new Snapshot(prior.version(),prior.settings(),prior.appId(),prior.credential(),prior.credentialError(),false);
        String type=e.getClass().getSimpleName();
        if (!type.equals(lastReadError)) log.warn("运行配置读取失败 reason={}",type);
        lastReadError=type;
    }
    private synchronized void activate(Snapshot snapshot) {
        if (snapshot.version()<active.version()) return;
        if (snapshot.credentialError() && !active.credentialError()) {
            log.warn("运行配置中的微信密钥无法解密 version={}",snapshot.version());
        }
        active=snapshot;
    }

    public List<Revision> history() {
        return db.query("""
            SELECT r.id,r.settings_json,a.username,r.created_at FROM sb_runtime_config_revision r
            JOIN sb_admin_account a ON a.id=r.actor_id ORDER BY r.id DESC LIMIT 40
            """, (row,n) -> new Revision(Long.toString(row.getLong(1)),decode(row.getString(2)),row.getString(3),
            row.getObject(4,LocalDateTime.class).toInstant(ZoneOffset.UTC).toString()));
    }
    public RuntimeSettings historical(long version) {
        var revisions=db.query("SELECT settings_json FROM sb_runtime_config_revision WHERE id=?",
            (row,n)->decode(row.getString(1)),version);
        if (revisions.isEmpty()) throw ApiProblem.notFound();
        return revisions.getFirst();
    }

    public Snapshot publish(long expected, RuntimeSettings values, WechatCredentials replacement, long actor,
            String action, String requestId) {
        var before=current();
        if (!storeReady) { refresh(); before=current(); }
        if (!storeReady) throw new ApiProblem(HttpStatus.SERVICE_UNAVAILABLE,50320,"运行配置库未就绪，请核对运行配置表是否已初始化");
        if (before.version()!=expected) throw conflict();
        if (values==null) throw ApiProblem.badRequest("缺少运行设置");
        var previous=before;
        var candidate=replacement==null?previous.credential():replacement;
        if (replacement!=null && !previous.appId().isEmpty() && !previous.appId().equals(replacement.appId())) {
            throw ApiProblem.invalidInput("已有 AppID 不可直接换绑");
        }
        if ((values.loginEnabled() || values.remindersEnabled()) && candidate==null) {
            throw ApiProblem.invalidInput("请先填写可用的微信凭据，或关闭登录和微信通知");
        }
        boolean writeSecret=replacement!=null || (expected==0 && candidate!=null);
        if (writeSecret && !cipher.ready()) throw ApiProblem.invalidInput("服务器未配置有效的运行配置主密钥");
        String changes=values.changesFrom(previous.settings(),replacement!=null);
        if (expected!=0 && changes.isEmpty()) throw ApiProblem.invalidInput("没有可发布的修改");
        String content=encode(values);
        var next=tx.execute(status -> {
            // 验证微信不占数据库事务；提交时再核对管理员没有被禁用或降权。
            var roles=db.queryForList("SELECT role FROM sb_admin_account WHERE id=? AND enabled=TRUE FOR UPDATE",String.class,actor);
            if (roles.size()!=1 || !"OWNER".equals(roles.getFirst())) {
                throw new ApiProblem(HttpStatus.FORBIDDEN,40320,"只有管理者可以发布配置");
            }
            Long head=db.queryForObject("SELECT COALESCE(active_version,0) FROM sb_runtime_config WHERE id=1 FOR UPDATE",Long.class);
            if (head==null || head!=expected) throw conflict();
            if (candidate!=null && (replacement!=null || expected==0)) {
                // 对新库首次绑定或旧库导入，绝不把另一个 AppID 的账号默认为新账号。
                var ids=db.queryForList("SELECT DISTINCT app_id FROM sb_user LIMIT 2",String.class);
                if (ids.stream().anyMatch(id->!id.equals(candidate.appId()))) {
                    throw ApiProblem.invalidInput("已有用户的 AppID 与所填 AppID 不一致");
                }
            }
            var now=LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
            var key=new GeneratedKeyHolder();
            db.update(connection -> {
                var statement=connection.prepareStatement(
                    "INSERT INTO sb_runtime_config_revision(settings_json,actor_id,created_at) VALUES (?,?,?)",Statement.RETURN_GENERATED_KEYS);
                statement.setString(1,content); statement.setLong(2,actor); statement.setObject(3,now);
                return statement;
            },key);
            long version=java.util.Objects.requireNonNull(key.getKey()).longValue();
            var effective=candidate;
            if (writeSecret) {
                effective=new WechatCredentials(candidate.appId(),candidate.secret(),version);
                try {
                    var sealed=cipher.seal(effective);
                    db.update("""
                        INSERT INTO sb_runtime_secret(id,app_id,credential_version,key_id,nonce,sealed)
                        VALUES(1,?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE app_id=incoming.app_id,
                        credential_version=incoming.credential_version,key_id=incoming.key_id,nonce=incoming.nonce,sealed=incoming.sealed
                        """,effective.appId(),version,RuntimeSecretCipher.KEY_ID,sealed.nonce(),sealed.sealed());
                } catch (GeneralSecurityException e) {
                    throw ApiProblem.unavailable();
                }
            }
            if (!values.reminderTemplateId().equals(previous.settings().reminderTemplateId())) {
                db.update("""
                    UPDATE sb_reminder_delivery SET status='EXPIRED',finished_at=?
                    WHERE status='PENDING' AND template_id<>?
                    """,now,values.reminderTemplateId());
            }
            if (values.remindersEnabled() && !previous.settings().remindersEnabled()) {
                db.update("UPDATE sb_reminder_delivery SET status='EXPIRED',finished_at=? WHERE status='PENDING' AND remind_at<=?",now,now);
            }
            db.update("UPDATE sb_runtime_config SET active_version=? WHERE id=1",version);
            db.update("""
                INSERT INTO sb_admin_audit(actor_id,action,outcome,config_version,summary,request_id,created_at)
                VALUES (?,?,'SUCCESS',?,?,?,?)
                """,actor,action,version,changes.isEmpty()?"部署配置已初始化":changes,requestId,now);
            return new Snapshot(version,values,effective==null?previous.appId():effective.appId(),effective,
                effective==null && previous.credentialError(),true);
        });
        // 提交后再向新请求暴露，一次替换整份快照；较旧的并发刷新不能覆盖新版本。
        activate(java.util.Objects.requireNonNull(next));
        return active;
    }

    public static ApiProblem conflict() {
        return new ApiProblem(HttpStatus.CONFLICT,40920,"配置已经更新，请刷新后再发布");
    }
    private String encode(RuntimeSettings settings) {
        try { return json.writeValueAsString(settings); }
        catch (JsonProcessingException e) { throw new IllegalStateException("配置编码失败"); }
    }
    private RuntimeSettings decode(String settings) {
        if (settings==null) throw new IllegalStateException("运行配置无效");
        try { return json.readValue(settings,RuntimeSettings.class).withSessionDefaults(legacy.settings()); }
        catch (JsonProcessingException e) { throw new IllegalStateException("运行配置无法解析"); }
    }
}
