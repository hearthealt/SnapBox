package com.snapbox.admin.service;

import com.snapbox.admin.mapper.AdminStatsMapper;
import com.snapbox.admin.mapper.AdminStatsMapper.*;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.service.HealthService;
import com.snapbox.storage.LocalMediaStorage;
import com.snapbox.storage.LocalMediaStorage.Disk;
import java.nio.file.Path;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.function.ToLongFunction;
import java.util.stream.Collectors;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class AdminData {
    private static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");
    private static final LocalDateTime FIRST=LocalDateTime.of(1970,1,1,0,0);
    private static final Set<String> USER_STATUS=Set.of("ACTIVE","LOCKED","PENDING_DELETION");
    private static final Set<String> AUDIT_ACTIONS=Set.of("LOGIN","LOGOUT","REAUTH","VERIFY_WECHAT","PUBLISH_CONFIG","ROLLBACK_CONFIG",
        AdminRecords.VIEW_RECORDS,AdminRecords.VIEW_RECORD,AdminRecords.VIEW_ATTACHMENT);
    private final AdminStatsMapper queries;
    private final HealthService health;
    private final LocalMediaText engines;
    private final LocalMediaStorage media;
    private final Clock clock;

    public record Day(String date,long users,long records) {}
    public record CollectionActivity(long savingUsers,List<Count> sources) {}
    public record Overview(long users,long newUsers,long newRecords,long records,long images,long voices,long queued,
        long failedReminders,String zone,List<Day> days,CollectionActivity activity) {}
    public record Storage(List<Count> records,List<Count> sources,List<Media> media,Disk disk) {}
    public record Operations(boolean dbUp,Disk disk,boolean ocr,boolean voice,List<Job> jobs,List<Count> reminders,
        List<Count> failures,String sampledAt) {}

    public AdminData(AdminStatsMapper queries,HealthService health,LocalMediaText engines,LocalMediaStorage media,Clock clock) {
        this.queries=queries; this.health=health; this.engines=engines; this.media=media; this.clock=clock;
    }

    public Overview overview(int days) {
        if (!Set.of(7,14,30,90).contains(days)) throw ApiProblem.badRequest("统计范围只支持 7、14、30 或 90 天");
        LocalDate today=LocalDate.now(clock.withZone(ZONE));
        LocalDate first=today.minusDays(days-1L);
        var start=utc(first);
        var stop=utc(today.plusDays(1));
        var usage=queries.recordUsage(start,stop);
        var users=series(queries.userDays(start,stop)); var records=series(usage.days());
        var points=first.datesUntil(today.plusDays(1)).map(d->{
            String date=d.toString(); return new Day(date,users.applyAsLong(date),records.applyAsLong(date));
        }).toList();
        var files=queries.media(FIRST);
        return new Overview(queries.users(),points.stream().mapToLong(Day::users).sum(),points.stream().mapToLong(Day::records).sum(),
            queries.records(),mediaCount(files,"image"),mediaCount(files,"voice"),queries.queued(),
            queries.reminderFailures(start,stop),ZONE.getId(),points,new CollectionActivity(usage.savingUsers(),usage.sources()));
    }
    public Storage storage(int days) {
        if (!Set.of(0,7,30,90,365).contains(days)) throw ApiProblem.badRequest("占用范围只支持全部、近 7、30、90 或 365 天");
        var start=days==0?FIRST:utc(LocalDate.now(clock.withZone(ZONE)).minusDays(days-1L));
        return new Storage(queries.recordStatuses(start),queries.sources(start),queries.media(start),media.disk());
    }
    public Operations operations() {
        var disk=media.disk();
        boolean ocr=engines.available("image"),voice=engines.available("voice");
        String time=clock.instant().toString();
        try {
            health.checkReadiness();
            return new Operations(true,disk,ocr,voice,queries.jobs(),queries.reminders(),
                queries.failureCodes(utc(LocalDate.now(clock.withZone(ZONE)).minusDays(6))),time);
        } catch (DataAccessException | ApiProblem e) {
            return new Operations(false,disk,ocr,voice,List.of(),List.of(),List.of(),time);
        }
    }
    public Page<User> users(int page,int size,String id,String status,String nickname,LocalDate from,LocalDate to,Principal principal) {
        validatePage(page,size);
        if (status!=null && !USER_STATUS.contains(status)) throw ApiProblem.badRequest("不支持此账号状态");
        if (!validDate(from) || !validDate(to) || (from!=null && to!=null && from.isAfter(to))) throw ApiProblem.badRequest("注册日期范围无效");
        Long number=null;
        if (id!=null) {
            try {
                if (!id.matches("[0-9]{1,19}")) throw new NumberFormatException();
                number=Long.valueOf(id);
                if (number<1) throw new NumberFormatException();
            } catch (NumberFormatException e) { throw ApiProblem.badRequest("用户编号无效"); }
        }
        String term=nickname==null?"":nickname.strip();
        boolean owner=principal.owner();
        // 只读账号不能查看昵称，也不能通过筛选结果推断昵称。
        if (!term.isEmpty() && !owner) throw new ApiProblem(HttpStatus.FORBIDDEN,40320,"只有管理者可以按用户昵称搜索");
        if (term.codePointCount(0,term.length())>100) throw ApiProblem.badRequest("昵称搜索词不能超过 100 个字符");
        return queries.users(page,size,number,status,term.isEmpty()?null:term,
            from==null?null:utc(from),to==null?null:utc(to.plusDays(1)),owner);
    }
    public Path avatar(long id,Principal principal) {
        if (!principal.owner()) throw new ApiProblem(HttpStatus.FORBIDDEN,40320,"只有管理者可以查看用户头像");
        if (id<1) throw ApiProblem.notFound();
        // 只读取数据库绑定的头像，不能通过此接口读取收纳附件或请求指定的路径。
        String key=queries.avatarKey(id);
        if (key==null || !key.startsWith("avatars/") || !key.endsWith(".jpg")) throw ApiProblem.notFound();
        return media.read(key);
    }
    public Page<Audit> audit(int page,int size,String action) {
        validatePage(page,size);
        if (action!=null && !AUDIT_ACTIONS.contains(action)) throw ApiProblem.badRequest("不支持此审计类型");
        return queries.audit(page,size,action);
    }
    private static void validatePage(int page,int size) {
        if (page<1 || page>10_000 || size<1 || size>100) throw ApiProblem.badRequest("分页超出范围，请缩小筛选范围");
    }
    private static boolean validDate(LocalDate date) { return date==null || date.getYear()>=1970 && date.getYear()<=2099; }
    private static LocalDateTime utc(LocalDate date) { return LocalDateTime.ofInstant(date.atStartOfDay(ZONE).toInstant(),ZoneOffset.UTC); }
    private static ToLongFunction<String> series(List<Count> counts) {
        var index=counts.stream().collect(Collectors.toMap(Count::label,Count::count));
        return label->index.getOrDefault(label,0L);
    }
    private static long mediaCount(List<Media> files,String kind) {
        return files.stream().filter(file->kind.equals(file.kind())).mapToLong(Media::count).sum();
    }
}
