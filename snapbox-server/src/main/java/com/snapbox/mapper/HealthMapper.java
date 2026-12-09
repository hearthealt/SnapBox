package com.snapbox.mapper;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface HealthMapper {
    // 不返回个人数据；检查核心表、媒体识别迁移及运行账号的读取权限。
    @Select("""
        SELECT OCTET_LENGTH(avatar_path) FROM sb_user
        UNION ALL SELECT user_id FROM sb_session
        UNION ALL SELECT LENGTH(reminder_repeat)+LENGTH(reminder_zone)+LENGTH(content_digest) FROM sb_record
        UNION ALL SELECT user_id FROM sb_idempotency_key
        UNION ALL SELECT LENGTH(text_status)+LENGTH(extracted_text)+LENGTH(recognition_at)+LENGTH(recognition_run) FROM sb_attachment
        UNION ALL SELECT LENGTH(path) FROM sb_media_gc
        UNION ALL SELECT id FROM sb_tag
        UNION ALL SELECT record_id FROM sb_record_tag
        UNION ALL SELECT record_id FROM sb_reminder_delivery
        UNION ALL SELECT user_id FROM sb_backup_import
        LIMIT 0
        """)
    List<Long> probeTables();
}
