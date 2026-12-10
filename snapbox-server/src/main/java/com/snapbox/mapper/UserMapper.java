package com.snapbox.mapper;

import com.snapbox.entity.UserAccount;
import com.snapbox.entity.UserProfile;
import java.time.LocalDateTime;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface UserMapper {
    // 同一小程序下的同一微信身份只建一个账号；重复登录只更新登录时间。
    @Insert("""
        INSERT INTO sb_user (app_id, openid, created_at, updated_at, last_login_at)
        VALUES (#{appId}, #{openid}, #{now}, #{now}, #{now})
        ON DUPLICATE KEY UPDATE last_login_at = #{now}
        """)
    void upsertIdentity(@Param("appId") String appId, @Param("openid") String openid, @Param("now") LocalDateTime now);

    // 关闭注册时只更新已存在且有效的身份，绝不补建账号。
    @Update("UPDATE sb_user SET last_login_at = #{now} WHERE app_id = #{appId} AND openid = #{openid} AND status = 'ACTIVE'")
    void touchIdentity(@Param("appId") String appId, @Param("openid") String openid, @Param("now") LocalDateTime now);

    @Select("""
        SELECT id, nickname, zone_id, avatar_path FROM sb_user
        WHERE app_id = #{appId} AND openid = #{openid} AND status = 'ACTIVE'
        """)
    UserProfile profileByIdentity(@Param("appId") String appId, @Param("openid") String openid);

    @Select("SELECT id, nickname, zone_id, avatar_path FROM sb_user WHERE id = #{id} AND status = 'ACTIVE'")
    UserProfile profile(@Param("id") long id);

    @Update("""
        UPDATE sb_user SET nickname = COALESCE(#{nickname,jdbcType=VARCHAR}, nickname),
            avatar_path = COALESCE(#{path,jdbcType=VARCHAR},avatar_path),
            zone_id = COALESCE(#{zoneId,jdbcType=VARCHAR},zone_id), updated_at = #{now}
        WHERE id = #{id} AND status = 'ACTIVE'
        """)
    void updateProfile(@Param("id") long id, @Param("nickname") String nickname,
                       @Param("path") String path, @Param("zoneId") String zoneId, @Param("now") LocalDateTime now);

    // 只在写事务中调用，锁住有效账号，使同一账号的写入与重试串行。
    @Select("SELECT id, nickname, zone_id, app_id FROM sb_user WHERE id = #{id} AND status = 'ACTIVE' FOR UPDATE")
    UserAccount lockActive(@Param("id") long id);

    // 清理回收站允许处理已锁定的账号，但仍须先锁账号、再锁记录。
    @Select("SELECT id FROM sb_user WHERE id=#{id} FOR UPDATE")
    Long lockId(@Param("id") long id);
}
