package com.snapbox.mapper;

import com.snapbox.entity.AttachmentText;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface RecognitionMapper {
    String JOIN = " sb_attachment a JOIN sb_record r ON a.user_id=r.user_id AND a.record_id=r.id ";
    String VISIBLE = " a.status='BOUND' AND r.deleted_at IS NULL AND r.purge_requested_at IS NULL ";
    String OWNER = "a.user_id=#{owner} AND a.record_id=#{record}";
    String ELIGIBLE = "(a.text_status='PENDING' OR (a.text_status='RUNNING' AND a.recognition_at<=#{stale}))";
    String FIELDS = "a.id,a.kind,a.text_status AS status,a.extracted_text AS text";

    @Select("SELECT " + FIELDS + " FROM " + JOIN + " WHERE " + VISIBLE + " AND " + OWNER + " ORDER BY a.sort_order,a.id")
    List<AttachmentText> list(@Param("owner") long owner, @Param("record") long record);

    @Select("SELECT " + FIELDS + " FROM " + JOIN + " WHERE " + VISIBLE + " AND " + OWNER + " AND a.id=#{id}")
    AttachmentText get(@Param("owner") long owner, @Param("record") long record, @Param("id") long id);

    @Select("SELECT COUNT(*) FROM " + JOIN + " WHERE " + VISIBLE + " AND a.user_id=#{owner} AND a.text_status IN ('PENDING','RUNNING')")
    int queued(long owner);

    @Update("UPDATE " + JOIN + " SET a.text_status='PENDING',a.recognition_at=#{now},a.recognition_run=NULL,a.extracted_text=NULL WHERE "
        + VISIBLE + " AND " + OWNER + " AND a.id=#{id} AND a.text_status IN ('NONE','EMPTY','FAILED')")
    int enqueue(@Param("owner") long owner,@Param("record") long record,@Param("id") long id,@Param("now") LocalDateTime now);

    @Select("SELECT a.id,a.kind,a.stored_path,a.recognition_at AS queuedAt FROM " + JOIN + " WHERE " + VISIBLE + " AND " + ELIGIBLE
        + " AND ((#{image} AND a.kind='image') OR (#{voice} AND a.kind='voice')) ORDER BY a.recognition_at,a.id LIMIT 1")
    AttachmentText.Task next(@Param("stale") LocalDateTime stale,@Param("image") boolean image,@Param("voice") boolean voice);

    @Update("UPDATE " + JOIN + " SET a.text_status='RUNNING',a.recognition_at=#{now},a.recognition_run=#{run} WHERE "
        + VISIBLE + " AND a.id=#{id} AND " + ELIGIBLE)
    int claim(@Param("id") long id,@Param("run") String run,@Param("now") LocalDateTime now,@Param("stale") LocalDateTime stale);

    @Update("UPDATE " + JOIN + " SET a.text_status=#{status},a.extracted_text=#{text,jdbcType=VARCHAR},"
        + "a.recognition_at=#{now},a.recognition_run=NULL WHERE " + VISIBLE + " AND a.id=#{id} AND a.recognition_run=#{run} AND a.text_status='RUNNING'")
    int finish(@Param("id") long id,@Param("run") String run,@Param("status") String status,@Param("text") String text,@Param("now") LocalDateTime now);
}
