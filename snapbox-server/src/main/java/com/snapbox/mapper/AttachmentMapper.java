package com.snapbox.mapper;

import com.snapbox.entity.AttachmentRow;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface AttachmentMapper {
    String COLUMNS = "a.id,a.user_id,a.record_id,a.upload_key,a.digest,a.kind,a.stored_path,a.thumb_path,a.mime_type,"
        + "a.size_bytes,a.width_px,a.height_px,a.duration_ms,a.status,a.expires_at";

    @Insert("""
        INSERT INTO sb_attachment(user_id,upload_key,digest,kind,stored_path,thumb_path,mime_type,size_bytes,
          width_px,height_px,duration_ms,status,expires_at,created_at)
        VALUES(#{a.userId},#{a.uploadKey},#{a.digest},#{a.kind},#{a.storedPath},#{a.thumbPath},#{a.mimeType},
          #{a.sizeBytes},#{a.widthPx},#{a.heightPx},#{a.durationMs},'UPLOADING',#{a.expiresAt},#{now})
        """)
    void reserve(@Param("a") AttachmentRow row, @Param("now") LocalDateTime now);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a WHERE a.user_id=#{user} AND a.upload_key=#{key}")
    AttachmentRow forUpload(@Param("user") long user, @Param("key") String key);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a WHERE a.user_id=#{user} AND a.id=#{id} FOR UPDATE")
    AttachmentRow owned(@Param("user") long user, @Param("id") long id);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a WHERE a.user_id=#{user} AND a.id=#{id} AND a.status='STAGED' AND a.expires_at>#{now}")
    AttachmentRow staged(@Param("user") long user,@Param("id") long id,@Param("now") LocalDateTime now);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a WHERE a.user_id=#{user} AND a.record_id=#{record} AND a.status='BOUND' ORDER BY a.sort_order,a.id")
    List<AttachmentRow> bound(@Param("user") long user, @Param("record") long record);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a JOIN sb_record r ON r.user_id=a.user_id AND r.id=a.record_id "
        + "WHERE a.user_id=#{user} AND a.id=#{id} AND a.status='BOUND' AND r.deleted_at IS NULL AND r.purge_requested_at IS NULL")
    AttachmentRow readable(@Param("user") long user, @Param("id") long id);

    @Select("SELECT COALESCE(SUM(size_bytes),0) FROM sb_attachment WHERE user_id=#{user} AND status<>'DELETED'")
    long usage(long user);

    @Update("UPDATE sb_attachment SET status=#{to} WHERE user_id=#{user} AND id=#{id} AND status=#{from}")
    int transition(@Param("user") long user, @Param("id") long id, @Param("from") String from, @Param("to") String to);

    @Update("UPDATE sb_attachment SET status='BOUND',record_id=#{record},sort_order=#{position},expires_at=NULL WHERE user_id=#{user} AND id=#{id}")
    int bind(@Param("user") long user, @Param("id") long id, @Param("record") long record, @Param("position") int position);

    @Update("UPDATE sb_attachment SET status='DELETING',record_id=NULL,expires_at=NULL,text_status='NONE',extracted_text=NULL,recognition_at=NULL,recognition_run=NULL WHERE user_id=#{user} AND id=#{id}")
    void retire(@Param("user") long user, @Param("id") long id);

    @Update("UPDATE sb_attachment SET status='DELETING',record_id=NULL,expires_at=NULL,text_status='NONE',extracted_text=NULL,recognition_at=NULL,recognition_run=NULL WHERE user_id=#{user} AND record_id=#{record}")
    void retireRecord(@Param("user") long user, @Param("record") long record);

    @Update("UPDATE sb_attachment SET status='DELETING',expires_at=NULL WHERE status IN ('STAGED','FAILED','UPLOADING') AND expires_at<=#{now} ORDER BY id LIMIT 30")
    int expire(LocalDateTime now);

    @Select("SELECT " + COLUMNS + " FROM sb_attachment a WHERE a.status='DELETING' ORDER BY a.id LIMIT 30")
    List<AttachmentRow> pendingCleanup();

    @Update("UPDATE sb_attachment SET status='DELETED',size_bytes=0,expires_at=#{expires} WHERE id=#{id} AND status='DELETING'")
    void cleaned(@Param("id") long id, @Param("expires") LocalDateTime expires);

    @Delete("DELETE FROM sb_attachment WHERE status='DELETED' AND expires_at < #{now} LIMIT 100")
    void prune(LocalDateTime now);

    @Insert("INSERT IGNORE INTO sb_media_gc(path,eligible_at) VALUES(#{path},#{at})")
    void queue(@Param("path") String path, @Param("at") LocalDateTime at);

    @Select("SELECT path FROM sb_media_gc WHERE eligible_at <= #{now} ORDER BY eligible_at LIMIT 30")
    List<String> queued(LocalDateTime now);

    @Delete("DELETE FROM sb_media_gc WHERE path=#{path}")
    void unqueue(String path);
}
