package com.snapbox.admin.service;

import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.config.runtime.RuntimeSettings;
import com.snapbox.config.runtime.WechatCredentials;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.integration.wechat.WechatReminderClient;
import com.snapbox.integration.wechat.WechatReminderPolicy;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class AdminSettings {
    private final RuntimeConfigService runtime;
    private final AdminAccounts accounts;
    private final WechatReminderClient wechat;
    private final WechatReminderPolicy reminders;
    private final LocalMediaText engines;
    private final JdbcTemplate db;

    public record Check(String outcome,String summary,String checkedAt) {}
    public record View(String version,String source,RuntimeSettings settings,String appId,String credential,
        boolean masterKeyReady,boolean storeReady,boolean readable,boolean ocrReady,boolean voiceReady,
        String targetState,Check lastCheck) {}

    public AdminSettings(RuntimeConfigService runtime,AdminAccounts accounts,WechatReminderClient wechat,
            WechatReminderPolicy reminders,LocalMediaText engines,JdbcTemplate db) {
        this.runtime=runtime; this.accounts=accounts; this.wechat=wechat; this.reminders=reminders; this.engines=engines; this.db=db;
    }

    public View view() {
        var config=runtime.current();
        boolean store=runtime.storeReady();
        Check last=null;
        if (store) {
            var rows=db.query("""
                SELECT outcome,summary,created_at FROM sb_admin_audit WHERE action='VERIFY_WECHAT' ORDER BY id DESC LIMIT 1
                """, (r,n)->new Check(r.getString(1),r.getString(2),utc(r,3)));
            if (!rows.isEmpty()) last=rows.getFirst();
        }
        return new View(Long.toString(config.version()),config.version()==0?"DEPLOYMENT":"DATABASE",config.settings(),config.appId(),
            config.credentialError()?"ERROR":config.credential()==null?"MISSING":"CONFIGURED",runtime.keyReady(),store,
            config.readable(),engines.available("image"),engines.available("voice"),reminders.targetState(),last);
    }

    public List<RuntimeConfigService.Revision> history() { return runtime.storeReady()?runtime.history():List.of(); }

    public WechatReminderClient.Verification verify(Principal principal,String password,String appId,String secret,
            String template,String requestId) {
        accounts.requireOwner(principal,password,requestId);
        if (template!=null && !template.matches("[A-Za-z0-9_-]{0,128}")) throw ApiProblem.badRequest("提醒模板 ID 格式不正确");
        var current=runtime.current();
        var replacement=replacement(current,appId,secret);
        var result=wechat.verify(replacement==null?current.credential():replacement,template);
        accounts.audit(principal.id(),"VERIFY_WECHAT",result.passed()?"SUCCESS":"FAILED",result.message(),requestId);
        return result;
    }

    public View publish(Principal principal,String password,String expectedVersion,RuntimeSettings values,
            String appId,String secret,String rollbackVersion,String requestId) {
        accounts.requireOwner(principal,password,requestId);
        boolean rollback=rollbackVersion!=null;
        String action=rollback?"ROLLBACK_CONFIG":"PUBLISH_CONFIG";
        try {
            long expected=version(expectedVersion,false);
            var previous=runtime.current();
            if (previous.version()!=expected) throw RuntimeConfigService.conflict();
            if (!runtime.storeReady()) throw new ApiProblem(HttpStatus.SERVICE_UNAVAILABLE,50320,"运行配置库未就绪，请核对运行配置表是否已初始化");
            if (rollback) values=runtime.historical(version(rollbackVersion,true));
            if (values==null) throw ApiProblem.badRequest("缺少配置内容");
            values=values.withSessionDefaults(previous.settings());
            var candidate=rollback?null:replacement(previous,appId,secret);
            if (candidate!=null || (expected==0 && previous.credential()!=null)) {
                if (!runtime.keyReady()) throw ApiProblem.invalidInput("服务器未配置有效的运行配置主密钥");
            }
            boolean templateChanged=!values.reminderTemplateId().equals(previous.settings().reminderTemplateId());
            boolean checkTemplate=values.remindersEnabled() && (candidate!=null || expected==0
                || !previous.settings().remindersEnabled() || templateChanged);
            // 凭据轮换/首次入库一定查微信；通知启用、换模板也需要校验模板，未启用不发送。
            if (checkTemplate || candidate!=null || (expected==0 && previous.credential()!=null)) {
                var result=wechat.verify(candidate==null?previous.credential():candidate,checkTemplate?values.reminderTemplateId():null);
                if (!result.passed()) throw ApiProblem.invalidInput(result.message());
            }
            if ((!previous.settings().ocrEnabled() && values.ocrEnabled() && !engines.available("image"))
                || (!previous.settings().voiceEnabled() && values.voiceEnabled() && !engines.available("voice"))) {
                throw ApiProblem.invalidInput("请先在服务器配置对应识别引擎，再开启新识别请求");
            }
            runtime.publish(expected,values,candidate,principal.id(),action,requestId);
            return view();
        } catch (ApiProblem e) {
            accounts.audit(principal.id(),action,"FAILED","配置未发布："+e.getMessage(),requestId);
            throw e;
        }
    }

    private static WechatCredentials replacement(RuntimeConfigService.Snapshot current,String appId,String secret) {
        String requested=appId==null || appId.isBlank()?current.appId():appId;
        if (!current.appId().isEmpty() && !requested.equals(current.appId())) throw ApiProblem.invalidInput("已有 AppID 不可直接换绑");
        if (secret==null || secret.isEmpty()) {
            if (!requested.equals(current.appId())) throw ApiProblem.invalidInput("初次绑定需要同时填写 AppID 和 AppSecret");
            return null;
        }
        var result=WechatCredentials.of(requested,secret,0);
        if (result==null) throw ApiProblem.invalidInput("AppID 或 AppSecret 格式不正确");
        return result;
    }
    private static long version(String value,boolean positive) {
        try {
            if (value==null || !value.matches("[0-9]{1,19}")) throw new NumberFormatException();
            long version=Long.parseLong(value);
            if (positive && version==0) throw new NumberFormatException();
            return version;
        } catch (NumberFormatException e) { throw ApiProblem.badRequest("配置版本无效"); }
    }
    static String utc(ResultSet row,int column) throws SQLException {
        var value=row.getObject(column,LocalDateTime.class);
        return value==null?null:value.toInstant(ZoneOffset.UTC).toString();
    }
}
