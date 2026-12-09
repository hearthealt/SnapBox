package com.snapbox.mapper;

import com.snapbox.entity.IdempotencyReceipt;
import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

/** 创建回执按账号和操作隔离；由记录服务负责与正文一起提交。 */
@Mapper
public interface IdempotencyMapper {
    @Select("""
        SELECT request_digest, resource_id, expires_at FROM sb_idempotency_key
        WHERE user_id = #{owner} AND operation = 'record.create' AND client_key = #{key}
        """)
    IdempotencyReceipt receipt(@Param("owner") long owner, @Param("key") String key);

    @Insert("""
        INSERT INTO sb_idempotency_key (user_id, operation, client_key, request_digest, resource_id, created_at, expires_at)
        VALUES (#{owner}, 'record.create', #{key}, #{digest}, #{id}, #{now}, #{expires})
        """)
    void remember(@Param("owner") long owner, @Param("key") String key, @Param("digest") byte[] digest,
                  @Param("id") long id, @Param("now") LocalDateTime now, @Param("expires") LocalDateTime expires);
}
