package com.snapbox.admin.service;

import com.snapbox.exception.ApiProblem;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

@Service
public class AdminAccounts {
    private static final Logger log=LoggerFactory.getLogger(AdminAccounts.class);
    private final Semaphore hashing=new Semaphore(2);
    private final BCryptPasswordEncoder bcrypt=new BCryptPasswordEncoder(12);
    private final String dummy=bcrypt.encode(java.util.UUID.randomUUID().toString());
    private final JdbcTemplate db;
    private final Clock clock;
    private final boolean enabled;
    private final String bootstrapName;
    private String bootstrapPassword;

    public record Principal(long id,String username,String role) {
        public boolean owner() { return "OWNER".equals(role); }
    }
    private record Row(Principal principal,String hash,boolean enabled) {}

    public AdminAccounts(JdbcTemplate db,Clock clock,@Value("${SNAPBOX_ADMIN_ENABLED:false}") boolean enabled,
            @Value("${SNAPBOX_ADMIN_BOOTSTRAP_USERNAME:}") String username,
            @Value("${SNAPBOX_ADMIN_BOOTSTRAP_PASSWORD:}") String password) {
        this.db=db; this.clock=clock; this.enabled=enabled; this.bootstrapName=username; this.bootstrapPassword=password;
    }
    public boolean enabled() { return enabled; }

    @EventListener(ApplicationReadyEvent.class)
    public synchronized void initialize() {
        if (!enabled || bootstrapPassword==null || bootstrapPassword.isEmpty()) return;
        String password=bootstrapPassword; bootstrapPassword=null;
        try {
            if (db.queryForObject("SELECT COUNT(*) FROM sb_admin_account",Long.class)!=0) return;
            String name=normalized(bootstrapName);
            if (name==null || !validPassword(password) || password.length()<8) {
                log.warn("首个管理员未创建：用户名须为 3–64 位字母、数字、点、横线或下划线，密码须至少 8 位且不超过 72 字节");
                return;
            }
            // 同名重复启动绝不覆盖已有密码。首次初始化只在单节点维护窗口运行。
            db.update("""
                INSERT INTO sb_admin_account(username,password_hash,role,created_at) VALUES (?,?,'OWNER',?)
                ON DUPLICATE KEY UPDATE id=id
                """,name,bcrypt.encode(password),now());
            log.info("首个管理员已初始化，请移除启动配置中的引导密码");
        } catch (DataAccessException e) {
            log.warn("管理员初始化未完成，请确认 sb_admin_account 表已建且可写 reason={}",e.getClass().getSimpleName());
        }
    }

    public Principal login(String username,String password,String requestId) {
        String key=normalized(username);
        if (key==null || !validPassword(password)) throw rejected(null,requestId);
        var rows=db.query("SELECT id,username,role,password_hash,enabled FROM sb_admin_account WHERE username=?",
            (r,n)->new Row(new Principal(r.getLong(1),r.getString(2),r.getString(3)),r.getString(4),r.getBoolean(5)),key);
        Row row=rows.isEmpty()?null:rows.getFirst();
        if (!matches(password,row==null?dummy:row.hash()) || row==null || !row.enabled()) throw rejected(null,requestId);
        return row.principal();
    }

    void recordLogin(long id,String requestId) {
        db.update("UPDATE sb_admin_account SET last_login_at=? WHERE id=?",now(),id);
        audit(id,"LOGIN","SUCCESS","管理员已登录",requestId);
    }

    public void requireOwner(Principal principal,String password,String requestId) {
        if (!principal.owner()) throw new ApiProblem(HttpStatus.FORBIDDEN,40320,"只有管理者可以发布配置");
        var hashes=db.queryForList("SELECT password_hash FROM sb_admin_account WHERE id=? AND enabled=TRUE AND role='OWNER'",
            String.class,principal.id());
        if (!validPassword(password) || hashes.isEmpty() || !matches(password,hashes.getFirst())) {
            audit(principal.id(),"REAUTH","REJECTED","管理员密码确认未通过",requestId);
            throw new ApiProblem(HttpStatus.FORBIDDEN,40321,"当前管理员密码不正确");
        }
    }

    public void audit(Long id,String action,String outcome,String summary,String requestId) {
        db.update("""
            INSERT INTO sb_admin_audit(actor_id,action,outcome,summary,request_id,created_at) VALUES(?,?,?,?,?,?)
            """,id,action,outcome,summary,requestId,now());
    }
    private ApiProblem rejected(Long id,String requestId) {
        audit(id,"LOGIN","REJECTED","管理员登录未通过",requestId);
        return new ApiProblem(HttpStatus.UNAUTHORIZED,40120,"用户名或密码不正确");
    }
    private boolean matches(String password,String encoded) {
        if (!hashing.tryAcquire()) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42920,"管理员验证繁忙，请稍后再试");
        try { return bcrypt.matches(password,encoded); }
        finally { hashing.release(); }
    }
    private static String normalized(String name) {
        if (name==null) return null;
        String value=name.strip().toLowerCase(Locale.ROOT);
        return value.matches("[a-z0-9_.-]{3,64}")?value:null;
    }
    private static boolean validPassword(String s) {
        return s!=null && !s.isEmpty() && s.length()<=72 && s.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=72;
    }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC); }
}
