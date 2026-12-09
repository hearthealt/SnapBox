package com.snapbox.mapper;

import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 仅在已锁定并验证账号后的注销事务内调用。路径入队和业务行删除必须同时提交。 */
@Mapper
public interface AccountRemovalMapper {
    @Insert("""
        INSERT IGNORE INTO sb_media_gc(path,eligible_at)
        SELECT stored_path,#{at} FROM sb_attachment WHERE user_id=#{owner} AND status<>'DELETED'
        UNION ALL
        SELECT thumb_path,#{at} FROM sb_attachment WHERE user_id=#{owner} AND thumb_path IS NOT NULL AND status<>'DELETED'
        """)
    void queueAttachments(@Param("owner") long owner, @Param("at") LocalDateTime at);

    @Delete("DELETE FROM sb_attachment WHERE user_id=#{owner}")
    void deleteAttachments(@Param("owner") long owner);

    // 外键同时删除此账号的记录标签关联和微信提醒投递任务。
    @Delete("DELETE FROM sb_record WHERE user_id=#{owner}")
    void deleteRecords(@Param("owner") long owner);

    @Delete("DELETE FROM sb_tag WHERE user_id=#{owner}")
    void deleteTags(@Param("owner") long owner);

    @Delete("DELETE FROM sb_idempotency_key WHERE user_id=#{owner}")
    void deleteReceipts(@Param("owner") long owner);

    // 最后删除账号，外键撤销该账号所有设备的会话。
    @Delete("DELETE FROM sb_user WHERE id=#{owner}")
    int deleteAccount(@Param("owner") long owner);
}
