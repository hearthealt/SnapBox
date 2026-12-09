package com.snapbox.mapper;

import com.snapbox.entity.RecordInsert;
import com.snapbox.entity.RecordRow;
import com.snapbox.service.BackupService.Restored;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.*;

/** 归档的读写均使用当前会话的账号；文件内没有可用于指定目标账号的字段。 */
@Mapper
public interface BackupMapper {
    @Select("SELECT " + RecordMapper.DETAIL + " FROM sb_record r WHERE r.user_id=#{owner} AND r.id>#{after}"
        + " AND r.purge_requested_at IS NULL AND (r.deleted_at IS NULL OR r.purge_after>#{now}) ORDER BY r.id LIMIT 100")
    List<RecordRow> rows(@Param("owner") long owner, @Param("after") long after, @Param("now") LocalDateTime now);

    @Select("SELECT a.extracted_text FROM sb_attachment a WHERE a.user_id=#{owner} AND a.id=#{id} AND a.text_status='READY'")
    String extracted(@Param("owner") long owner, @Param("id") long id);

    @Select("SELECT id FROM sb_tag WHERE user_id=#{owner} AND name=#{name}")
    Long tagId(@Param("owner") long owner, @Param("name") String name);

    @Insert("""
        INSERT INTO sb_record(user_id,title,content,note,source_type,content_type,zone_id,recognized_data,recognition_override,
          created_at,updated_at,status,is_favorite,remind_at,deleted_at,purge_after,reminder_repeat,reminder_zone)
        VALUES(#{row.ownerId},#{row.title},#{row.content},#{row.note},#{row.sourceType},#{row.contentType},#{row.zoneId},
          #{row.recognized},#{row.overrideJson},#{row.createdAt},#{updated},#{state},#{favorite},#{reminder},#{deleted},#{purge},#{repeat},#{reminderZone,jdbcType=VARCHAR})
        """)
    void restoreRecord(@Param("row") RecordInsert row, @Param("updated") LocalDateTime updated, @Param("state") int state,
        @Param("favorite") boolean favorite, @Param("reminder") LocalDateTime reminder, @Param("deleted") LocalDateTime deleted,
        @Param("purge") LocalDateTime purge,@Param("repeat") String repeat,@Param("reminderZone") String reminderZone);

    @Update("UPDATE sb_attachment SET text_status='READY',extracted_text=#{text},recognition_at=#{now} WHERE user_id=#{owner} AND id=#{id}")
    void restoreText(@Param("owner") long owner, @Param("id") long id, @Param("text") String text, @Param("now") LocalDateTime now);

    @Select("SELECT records_count,attachments_count,tags_added,TRUE FROM sb_backup_import WHERE user_id=#{owner} AND archive_sha256=#{digest}")
    Restored receipt(@Param("owner") long owner, @Param("digest") byte[] digest);

    @Insert("""
        INSERT INTO sb_backup_import(user_id,archive_sha256,records_count,attachments_count,tags_added,restored_at)
        VALUES(#{owner},#{digest},#{result.records},#{result.attachments},#{result.tagsAdded},#{now})
        """)
    void remember(@Param("owner") long owner, @Param("digest") byte[] digest, @Param("result") Restored result, @Param("now") LocalDateTime now);
}
