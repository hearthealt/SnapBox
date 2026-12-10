package com.snapbox.admin.mapper;

import com.snapbox.admin.mapper.AdminStatsMapper.Page;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** 管理后台的只读收纳查询；附件存储键只在服务端使用。 */
@Repository
public class AdminRecordMapper {
    private static final String STATE = """
        CASE WHEN r.deleted_at IS NOT NULL THEN 'TRASH'
             WHEN r.status=2 THEN 'ARCHIVED' WHEN r.status=1 THEN 'DONE' ELSE 'ACTIVE' END
        """;
    private static final String SUMMARY = """
        r.id,r.title,u.nickname,r.content_type,
        CASE r.source_type WHEN 1 THEN 'image' WHEN 2 THEN 'voice' ELSE 'text' END AS source,
        """ + STATE + " AS state,r.is_favorite,r.created_at";
    private static final String OWNER_JOIN = " FROM sb_record r JOIN sb_user u ON u.id=r.user_id";
    // 可恢复的回收站记录仍可查；已要求清理、已超保留期或待注销的数据不重新暴露。
    private static final String VISIBLE = "u.status<>'PENDING_DELETION' AND r.purge_requested_at IS NULL"
        + " AND (r.deleted_at IS NULL OR r.purge_after>?)";

    public record Summary(String id,String title,String nickname,int contentType,String source,String status,
        boolean favorite,String createdAt) {}
    public record RecordRow(Summary summary,String content,String note,String recognizedData,String recognitionOverride,
        String zoneId,String updatedAt,String deletedAt,String purgeAfter,String remindAt,String reminderRepeat,
        String reminderZone,String deliveryStatus) {}
    public record Attachment(String id,String kind,long bytes,int width,int height,int durationMs,
        boolean hasThumbnail,String textStatus,String extractedText) {}
    public record FileRef(String kind,String originalKey,String thumbKey) {}

    private final JdbcTemplate db;
    public AdminRecordMapper(JdbcTemplate db) { this.db=db; }

    public Page<Summary> page(int page,int size,Integer source,String status,String keyword,LocalDateTime start,LocalDateTime stop,LocalDateTime now) {
        var where=new StringBuilder(" WHERE ").append(VISIBLE);
        var args=new ArrayList<Object>();
        args.add(now);
        if (source!=null) { where.append(" AND r.source_type=?"); args.add(source); }
        if ("TRASH".equals(status)) where.append(" AND r.deleted_at IS NOT NULL");
        else if (status!=null) {
            where.append(" AND r.deleted_at IS NULL AND r.status=?");
            args.add(switch (status) { case "DONE" -> 1; case "ARCHIVED" -> 2; default -> 0; });
        }
        if (start!=null) { where.append(" AND r.created_at>=?"); args.add(start); }
        if (stop!=null) { where.append(" AND r.created_at<?"); args.add(stop); }
        if (keyword!=null) {
            // 关键词按文字匹配，百分号和下划线不当成通配符。
            where.append(" AND (LOCATE(?,r.title)>0 OR LOCATE(?,r.content)>0 OR LOCATE(?,r.note)>0 OR LOCATE(?,u.nickname)>0)");
            for (int i=0;i<4;i++) args.add(keyword);
        }
        Long total=db.queryForObject("SELECT COUNT(*)"+OWNER_JOIN+where,Long.class,args.toArray());
        args.add(size); args.add((long)(page-1)*size);
        var items=db.query("SELECT "+SUMMARY+OWNER_JOIN+where+" ORDER BY r.created_at DESC,r.id DESC LIMIT ? OFFSET ?",
            (row,n)->summary(row),args.toArray());
        return new Page<>(items,total==null?0:total,page,size);
    }

    public RecordRow detail(long id,LocalDateTime now) {
        return db.query("SELECT "+SUMMARY+"""
            ,r.content,r.note,r.recognized_data,r.recognition_override,r.zone_id,r.updated_at,r.deleted_at,
            r.purge_after,r.remind_at,r.reminder_repeat,r.reminder_zone,d.status AS delivery_status
            """+OWNER_JOIN+" LEFT JOIN sb_reminder_delivery d ON d.record_id=r.id AND d.user_id=r.user_id AND d.remind_at=r.remind_at"
            +" WHERE r.id=? AND "+VISIBLE,
            (r,n)->new RecordRow(summary(r),r.getString("content"),r.getString("note"),r.getString("recognized_data"),
                r.getString("recognition_override"),r.getString("zone_id"),utc(r,"updated_at"),utc(r,"deleted_at"),
                utc(r,"purge_after"),utc(r,"remind_at"),r.getString("reminder_repeat"),r.getString("reminder_zone"),
                r.getString("delivery_status")),id,now).stream().findFirst().orElse(null);
    }

    public List<String> tags(long id) {
        return db.queryForList("""
            SELECT t.name FROM sb_record_tag rt JOIN sb_tag t ON t.user_id=rt.user_id AND t.id=rt.tag_id
            WHERE rt.record_id=? ORDER BY t.name,t.id
            """,String.class,id);
    }
    public List<Attachment> attachments(long id) {
        return db.query("""
            SELECT a.id,a.kind,a.size_bytes,a.width_px,a.height_px,a.duration_ms,
                a.thumb_path IS NOT NULL AS has_thumb,a.text_status,a.extracted_text
            FROM sb_attachment a JOIN sb_record r ON r.id=a.record_id AND r.user_id=a.user_id
            WHERE r.id=? AND a.status='BOUND' ORDER BY a.sort_order,a.id
            """,(r,n)->new Attachment(r.getString(1),r.getString(2),r.getLong(3),r.getInt(4),r.getInt(5),r.getInt(6),
                r.getBoolean(7),r.getString(8),r.getString(9)),id);
    }
    public FileRef file(long record,long attachment,LocalDateTime now) {
        return db.query("SELECT a.kind,a.stored_path,a.thumb_path"+OWNER_JOIN
            +" JOIN sb_attachment a ON r.id=a.record_id AND r.user_id=a.user_id"
            +" WHERE r.id=? AND a.id=? AND a.status='BOUND' AND "+VISIBLE,
            (r,n)->new FileRef(r.getString(1),r.getString(2),r.getString(3)),record,attachment,now).stream().findFirst().orElse(null);
    }
    private static Summary summary(ResultSet r) throws SQLException {
        return new Summary(r.getString("id"),r.getString("title"),r.getString("nickname"),r.getInt("content_type"),
            r.getString("source"),r.getString("state"),r.getBoolean("is_favorite"),utc(r,"created_at"));
    }
    private static String utc(ResultSet row,String name) throws SQLException {
        var time=row.getObject(name,LocalDateTime.class);
        return time==null?null:time.toInstant(ZoneOffset.UTC).toString();
    }
}
