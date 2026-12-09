package com.snapbox.mapper;

import com.snapbox.entity.UserAccount;
import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface SessionMapper {
    @Insert("""
        INSERT INTO sb_session (token_digest, user_id, created_at, expires_at)
        VALUES (#{digest}, #{user}, #{now}, #{expires})
        """)
    void insert(@Param("digest") byte[] digest, @Param("user") long user,
                @Param("now") LocalDateTime now, @Param("expires") LocalDateTime expires);

    // 校验有效期和账号状态只查一次；即使清理任务未运行，过期令牌也不能使用。
    @Select("""
        SELECT u.id, u.nickname, u.zone_id, u.app_id
        FROM sb_session s JOIN sb_user u ON u.id = s.user_id
        WHERE s.token_digest = #{digest} AND s.expires_at > #{now} AND u.status = 'ACTIVE'
        """)
    UserAccount activeAccount(@Param("digest") byte[] digest, @Param("now") LocalDateTime now);

    @Delete("DELETE FROM sb_session WHERE token_digest = #{digest}")
    void revoke(@Param("digest") byte[] digest);

    @Delete("DELETE FROM sb_session WHERE expires_at <= #{now} ORDER BY expires_at, token_digest LIMIT 500")
    void deleteExpired(@Param("now") LocalDateTime now);
}
