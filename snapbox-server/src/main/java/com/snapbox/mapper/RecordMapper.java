package com.snapbox.mapper;

import com.snapbox.dto.RecordDtos.Duplicate;
import com.snapbox.dto.RecordDtos.Filter;
import com.snapbox.entity.*;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface RecordMapper {
    String DETAIL="r.id,r.title,r.content,r.note,r.content_type,r.status,r.is_favorite,r.version,r.zone_id,r.created_at,r.updated_at,"
        +"r.source_type,r.recognized_data,r.recognition_override,r.remind_at,r.deleted_at,r.purge_after,r.purge_requested_at,r.reminder_repeat,r.reminder_zone";
    String SUMMARY="r.id,r.title,r.content_type,r.status,r.is_favorite,LEFT(TRIM(COALESCE(r.content,'')),120),r.version,r.created_at,"
        +"(SELECT COUNT(*) FROM sb_attachment a WHERE a.user_id=r.user_id AND a.record_id=r.id AND a.status='BOUND'),"
        +"(SELECT a.id FROM sb_attachment a WHERE a.user_id=r.user_id AND a.record_id=r.id AND a.status='BOUND' AND a.kind='image' ORDER BY a.sort_order,a.id LIMIT 1),r.remind_at,r.reminder_repeat,r.reminder_zone";
    String LIVE="r.deleted_at IS NULL AND r.purge_requested_at IS NULL";
    String TRASH="r.id,r.user_id,r.title,r.version,r.deleted_at,r.purge_after";

    @Insert("""
        INSERT INTO sb_record (user_id,title,content,note,source_type,content_type,zone_id,recognized_data,recognition_override,created_at,updated_at)
        VALUES (#{row.ownerId},#{row.title},#{row.content},#{row.note},#{row.sourceType},#{row.contentType},#{row.zoneId},
                #{row.recognized},#{row.overrideJson},#{row.createdAt},#{row.createdAt})
        """)
    void insert(@Param("row") RecordInsert row);

    @Select("SELECT LAST_INSERT_ID()")
    long insertedId();

    @Select("SELECT "+DETAIL+" FROM sb_record r WHERE r.user_id=#{owner} AND r.id=#{id} AND "+LIVE)
    RecordRow visible(@Param("owner") long owner,@Param("id") long id);

    @Select("SELECT "+DETAIL+" FROM sb_record r WHERE r.user_id=#{owner} AND r.id=#{id} FOR UPDATE")
    RecordRow lock(@Param("owner") long owner,@Param("id") long id);

    @Select("<script>SELECT "+SUMMARY+" FROM sb_record r WHERE r.user_id=#{owner} AND "+LIVE+" " + """
        <choose>
          <when test="filter.status != null">AND r.status=#{filter.status}</when>
          <otherwise>AND r.status IN (0,1)</otherwise>
        </choose>
        <if test="filter.contentType != null">AND r.content_type=#{filter.contentType}</if>
        <if test="filter.favorite != null">AND r.is_favorite=#{filter.favorite}</if>
        <if test="filter.startAt != null">AND r.created_at &gt;= #{filter.startAt}</if>
        <if test="filter.endAt != null">AND r.created_at &lt; #{filter.endAt}</if>
        <if test="filter.tagId != null">
          AND EXISTS (SELECT 1 FROM sb_record_tag rt WHERE rt.user_id=r.user_id AND rt.record_id=r.id AND rt.tag_id=#{filter.tagId})
        </if>
        <if test="filter.keyword != null">
          AND (LOCATE(#{filter.keyword},r.title)&gt;0 OR LOCATE(#{filter.keyword},r.content)&gt;0 OR LOCATE(#{filter.keyword},r.note)&gt;0
            OR EXISTS (SELECT 1 FROM sb_record_tag rt JOIN sb_tag t ON t.user_id=rt.user_id AND t.id=rt.tag_id
                       WHERE rt.user_id=r.user_id AND rt.record_id=r.id AND LOCATE(#{filter.keyword},t.name)&gt;0)
            OR EXISTS (SELECT 1 FROM sb_attachment a WHERE a.user_id=r.user_id AND a.record_id=r.id
                       AND a.status='BOUND' AND a.text_status='READY' AND LOCATE(#{filter.keyword},a.extracted_text)&gt;0))
        </if>
        <if test="afterTime != null">
          AND (r.created_at &lt; #{afterTime} OR (r.created_at=#{afterTime} AND r.id &lt; #{afterId}))
        </if>
        ORDER BY r.created_at DESC,r.id DESC LIMIT #{fetch}</script>
        """)
    List<RecordSummaryRow> page(@Param("owner") long owner,@Param("afterTime") LocalDateTime afterTime,
        @Param("afterId") long afterId,@Param("fetch") int fetch,@Param("filter") Filter filter);

    @Update("""
        UPDATE sb_record SET title=#{row.title},content=#{row.content},note=#{row.note},content_type=#{row.contentType},
          zone_id=#{row.zoneId},recognized_data=#{row.recognized},recognition_override=#{row.overrideJson},
          version=version+1,updated_at=#{row.createdAt} WHERE user_id=#{row.ownerId} AND id=#{id}
        """)
    void edit(@Param("id") long id,@Param("row") RecordInsert row);

    @Update("UPDATE sb_record SET is_favorite=#{favorite},version=version+1,updated_at=#{now} WHERE user_id=#{owner} AND id=#{id}")
    void favorite(@Param("owner") long owner,@Param("id") long id,@Param("favorite") boolean favorite,@Param("now") LocalDateTime now);

    @Update("""
        UPDATE sb_record SET status=#{status},remind_at=IF(#{status}=0,remind_at,NULL),
          reminder_repeat=IF(#{status}=0,reminder_repeat,'once'),reminder_zone=IF(#{status}=0,reminder_zone,NULL),
          version=version+1,updated_at=#{now} WHERE user_id=#{owner} AND id=#{id}
        """)
    void status(@Param("owner") long owner,@Param("id") long id,@Param("status") int status,@Param("now") LocalDateTime now);

    @Update("""
        UPDATE sb_record SET remind_at=#{at,jdbcType=TIMESTAMP},reminder_repeat=#{repeat},reminder_zone=#{zone,jdbcType=VARCHAR},
          version=version+1,updated_at=#{now} WHERE user_id=#{owner} AND id=#{id}
        """)
    void remind(@Param("owner") long owner,@Param("id") long id,@Param("at") LocalDateTime at,
                @Param("repeat") String repeat,@Param("zone") String zone,@Param("now") LocalDateTime now);

    @Update("UPDATE sb_record SET deleted_at=#{now},purge_after=#{until},remind_at=NULL,reminder_repeat='once',reminder_zone=NULL,version=version+1,updated_at=#{now} WHERE user_id=#{owner} AND id=#{id}")
    void trash(@Param("owner") long owner,@Param("id") long id,@Param("now") LocalDateTime now,@Param("until") LocalDateTime until);

    @Update("UPDATE sb_record SET deleted_at=NULL,purge_after=NULL,version=version+1,updated_at=#{now} WHERE user_id=#{owner} AND id=#{id}")
    void restore(@Param("owner") long owner,@Param("id") long id,@Param("now") LocalDateTime now);

    @Delete("DELETE FROM sb_record WHERE user_id=#{owner} AND id=#{id} AND deleted_at IS NOT NULL")
    void purge(@Param("owner") long owner,@Param("id") long id);

    @Select("<script>SELECT "+TRASH+" FROM sb_record r WHERE r.user_id=#{owner} AND r.deleted_at IS NOT NULL AND r.purge_after &gt; #{now} " + """
        AND r.purge_requested_at IS NULL
        <if test="after != null">AND (r.deleted_at &lt; #{after} OR (r.deleted_at=#{after} AND r.id &lt; #{id}))</if>
        ORDER BY r.deleted_at DESC,r.id DESC LIMIT #{fetch}</script>
        """)
    List<TrashRow> trashPage(@Param("owner") long owner,@Param("now") LocalDateTime now,@Param("after") LocalDateTime after,
                             @Param("id") long id,@Param("fetch") int fetch);

    @Select("SELECT "+TRASH+" FROM sb_record r WHERE r.deleted_at IS NOT NULL AND r.purge_after<=#{now} ORDER BY r.purge_after,r.id LIMIT 25")
    List<TrashRow> expired(LocalDateTime now);

    @Select("SELECT "+SUMMARY+" FROM sb_record r WHERE r.user_id=#{owner} AND "+LIVE
        +" AND r.status=0 AND r.remind_at IS NOT NULL ORDER BY r.remind_at,r.id LIMIT 100")
    List<RecordSummaryRow> reminders(long owner);

    @Select("SELECT CAST(r.id AS CHAR),r.title,r.status FROM sb_record r WHERE r.user_id=#{owner} AND "+LIVE
        + " AND r.content_digest=UNHEX(SHA2(NULLIF(TRIM(#{content}),''),256)) ORDER BY r.id DESC LIMIT 5")
    List<Duplicate> sameText(@Param("owner") long owner,@Param("content") String content);

    @Select("<script>SELECT CAST(r.id AS CHAR),r.title,r.status FROM sb_record r WHERE r.user_id=#{owner} AND "+LIVE+" " + """
        AND r.content_digest IS NULL
        AND (SELECT COUNT(*) FROM sb_attachment a WHERE a.user_id=r.user_id AND a.record_id=r.id AND a.status='BOUND')=#{count}
        <foreach collection="files" item="file" index="position">
          AND EXISTS (SELECT 1 FROM sb_attachment a WHERE a.user_id=r.user_id AND a.record_id=r.id AND a.status='BOUND'
              AND a.kind=#{file.kind} AND a.digest=#{file.digest} AND a.sort_order=#{position})
        </foreach>
        ORDER BY r.id DESC LIMIT 5</script>
        """)
    List<Duplicate> sameMedia(@Param("owner") long owner,@Param("files") List<AttachmentRow> files,@Param("count") int count);

    @Select("SELECT "+DETAIL+" FROM sb_record r WHERE r.user_id=#{owner} AND "+LIVE+" ORDER BY r.created_at DESC,r.id DESC LIMIT 501")
    List<RecordRow> exportRows(long owner);
}
