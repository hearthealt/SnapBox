package com.snapbox.admin.mapper;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** 管理后台只查必要的统计和资料，不读取正文、微信身份字段或识别结果。 */
@Repository
public class AdminStatsMapper {
    public record Count(String label,long count) {}
    public record RecordUsage(List<Count> days,long savingUsers,List<Count> sources) {}
    private record UsageRow(String day,long count,long users,long texts,long images,long voices) {}
    public record Media(String kind,long count,long bytes) {}
    public record Job(String kind,String status,long count) {}
    public record User(String id,String status,String createdAt,String lastLoginAt,long records,long bytes,
        String nickname,boolean hasAvatar) {}
    public record Audit(String id,String operator,String action,String outcome,String version,String summary,String requestId,String createdAt) {}
    public record Page<T>(List<T> items,long total,int page,int size) {}

    private final JdbcTemplate db;
    public AdminStatsMapper(JdbcTemplate db) { this.db=db; }

    public long users() { return count("SELECT COUNT(*) FROM sb_user"); }
    public long records() { return count("SELECT COUNT(*) FROM sb_record WHERE deleted_at IS NULL"); }
    public long queued() {
        return count("SELECT COUNT(*) FROM sb_attachment WHERE status='BOUND' AND text_status IN ('PENDING','RUNNING')");
    }
    public long reminderFailures(LocalDateTime start,LocalDateTime stop) {
        return count("SELECT COUNT(*) FROM sb_reminder_delivery WHERE finished_at>=? AND finished_at<? AND status IN ('FAILED','UNKNOWN')",start,stop);
    }
    public List<Count> userDays(LocalDateTime start,LocalDateTime stop) {
        return counts("""
            SELECT DATE(TIMESTAMPADD(HOUR,8,created_at)) AS day_key, COUNT(*) FROM sb_user
            WHERE created_at>=? AND created_at<? GROUP BY day_key ORDER BY day_key
            """,start,stop);
    }
    public RecordUsage recordUsage(LocalDateTime start,LocalDateTime stop) {
        // 日趋势和来源用同一批记录（包括仍在回收站的记录）；总计行跨天去重用户。
        var rows=db.query("""
            SELECT DATE(TIMESTAMPADD(HOUR,8,created_at)) AS day_key,COUNT(*),COUNT(DISTINCT user_id),
                SUM(source_type=0),SUM(source_type=1),SUM(source_type=2)
            FROM sb_record WHERE created_at>=? AND created_at<? GROUP BY day_key WITH ROLLUP
            """,(r,n)->new UsageRow(r.getString(1),r.getLong(2),r.getLong(3),r.getLong(4),r.getLong(5),r.getLong(6)),start,stop);
        var total=rows.stream().filter(row->row.day()==null).findFirst().orElse(new UsageRow(null,0,0,0,0,0));
        var days=rows.stream().filter(row->row.day()!=null).map(row->new Count(row.day(),row.count())).toList();
        return new RecordUsage(days,total.users(),List.of(new Count("text",total.texts()),
            new Count("image",total.images()),new Count("voice",total.voices())));
    }
    public List<Count> recordStatuses(LocalDateTime start) {
        return counts("""
            SELECT CASE WHEN deleted_at IS NOT NULL THEN 'TRASH'
                WHEN status=2 THEN 'ARCHIVED' WHEN status=1 THEN 'DONE' ELSE 'ACTIVE' END AS state_key,COUNT(*)
            FROM sb_record WHERE created_at>=? GROUP BY state_key ORDER BY state_key
            """,start);
    }
    public List<Count> sources(LocalDateTime start) {
        return counts("""
            SELECT CASE source_type WHEN 1 THEN 'image' WHEN 2 THEN 'voice' ELSE 'text' END AS source_key,COUNT(*)
            FROM sb_record WHERE created_at>=? GROUP BY source_key ORDER BY source_key
            """,start);
    }
    public List<Media> media(LocalDateTime start) {
        // 主文件字节数是逻辑计量，不含头像、缩略图或等待物理清理的孤儿文件。
        return db.query("""
            SELECT kind,COUNT(*),SUM(size_bytes) FROM sb_attachment
            WHERE status IN ('STAGED','BOUND') AND created_at>=? GROUP BY kind ORDER BY kind
            """,(r,n)->new Media(r.getString(1),r.getLong(2),r.getLong(3)),start);
    }
    public List<Job> jobs() {
        return db.query("""
            SELECT kind,text_status,COUNT(*) FROM sb_attachment
            WHERE status='BOUND' AND text_status<>'NONE' GROUP BY kind,text_status ORDER BY kind,text_status
            """,(r,n)->new Job(r.getString(1),r.getString(2),r.getLong(3)));
    }
    public List<Count> reminders() {
        return counts("SELECT status,COUNT(*) FROM sb_reminder_delivery GROUP BY status ORDER BY status");
    }
    public List<Count> failureCodes(LocalDateTime start) {
        return counts("""
            SELECT COALESCE(CAST(wx_errcode AS CHAR),'NO_CODE') AS failure_code,COUNT(*) AS n
            FROM sb_reminder_delivery WHERE finished_at>=? AND status IN ('FAILED','UNKNOWN')
            GROUP BY failure_code ORDER BY n DESC,failure_code LIMIT 12
            """,start);
    }
    public Page<User> users(int page,int size,Long id,String status,String nickname,LocalDateTime start,LocalDateTime stop,boolean includeProfile) {
        var where=new StringBuilder(" WHERE 1=1");
        var arguments=new ArrayList<Object>();
        if (id!=null) { where.append(" AND u.id=?"); arguments.add(id); }
        if (status!=null) { where.append(" AND u.status=?"); arguments.add(status); }
        if (nickname!=null) { where.append(" AND LOCATE(?,u.nickname)>0"); arguments.add(nickname); }
        if (start!=null) { where.append(" AND u.created_at>=?"); arguments.add(start); }
        if (stop!=null) { where.append(" AND u.created_at<?"); arguments.add(stop); }
        long total=count("SELECT COUNT(*) FROM sb_user u"+where,arguments.toArray());
        arguments.add(size); arguments.add((page-1)*size);
        // 先分页用户，再仅为当前页计算关联数量，避免用跨表管道扫描全库。
        // 只读账号不查询昵称；列表只判断有无头像，不返回存储路径。
        String profile=includeProfile?"u.nickname, (u.avatar_path IS NOT NULL AND u.avatar_path<>'') AS has_avatar"
            :"NULL AS nickname, FALSE AS has_avatar";
        var users=db.query("""
            SELECT u.id,u.status,u.created_at,u.last_login_at,
                (SELECT COUNT(*) FROM sb_record r WHERE r.user_id=u.id AND r.deleted_at IS NULL),
                (SELECT COALESCE(SUM(a.size_bytes),0) FROM sb_attachment a WHERE a.user_id=u.id AND a.status IN ('STAGED','BOUND')),
                u.nickname,u.has_avatar
            FROM (SELECT u.id,u.status,u.created_at,u.last_login_at,
            """+profile+" FROM sb_user u"+where+" ORDER BY u.created_at DESC,u.id DESC LIMIT ? OFFSET ?) u ORDER BY u.created_at DESC,u.id DESC",
            (r,n)->new User(r.getString(1),r.getString(2),utc(r,3),utc(r,4),r.getLong(5),r.getLong(6),r.getString(7),r.getBoolean(8)),
            arguments.toArray());
        return new Page<>(users,total,page,size);
    }
    public String avatarKey(long id) {
        var keys=db.queryForList("SELECT avatar_path FROM sb_user WHERE id=?",String.class,id);
        return keys.isEmpty()?null:keys.getFirst();
    }
    public Page<Audit> audit(int page,int size,String action) {
        String where=action==null?"":" WHERE x.action=?";
        var params=new ArrayList<>();
        if (action!=null) params.add(action);
        long total=count("SELECT COUNT(*) FROM sb_admin_audit x"+where,params.toArray());
        params.add(size); params.add((page-1)*size);
        var result=db.query("""
            SELECT x.id,a.username,x.action,x.outcome,x.config_version,x.summary,x.request_id,x.created_at
            FROM sb_admin_audit x LEFT JOIN sb_admin_account a ON x.actor_id=a.id
            """+where+" ORDER BY x.id DESC LIMIT ? OFFSET ?",(r,n)->new Audit(r.getString(1),r.getString(2),r.getString(3),
            r.getString(4),r.getString(5),r.getString(6),r.getString(7),utc(r,8)),params.toArray());
        return new Page<>(result,total,page,size);
    }
    private long count(String sql,Object... params) {
        Long value=db.queryForObject(sql,Long.class,params);
        return value==null?0:value;
    }
    private List<Count> counts(String sql,Object... params) {
        return db.query(sql,(r,n)->new Count(r.getString(1),r.getLong(2)),params);
    }
    private static String utc(ResultSet row,int column) throws SQLException {
        var time=row.getObject(column,LocalDateTime.class);
        return time==null?null:time.toInstant(ZoneOffset.UTC).toString();
    }
}
