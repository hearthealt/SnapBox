package com.snapbox.mapper;

import com.snapbox.entity.ReminderDelivery;
import com.snapbox.entity.ReminderDelivery.Status;
import java.time.LocalDateTime;
import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
public interface ReminderDeliveryMapper {
    String SAME_SCHEDULE = "record_id=#{job.recordId} AND user_id=#{job.userId} AND schedule_version=#{job.scheduleVersion}";

    @Select("SELECT EXISTS(SELECT 1 FROM sb_reminder_delivery WHERE " + SAME_SCHEDULE + " AND status='SENDING')")
    boolean stillSending(@Param("job") ReminderDelivery job);

    @Insert("""
        INSERT INTO sb_reminder_delivery (record_id,user_id,schedule_version,remind_at,template_id,target_state)
        VALUES (#{job.recordId},#{job.userId},#{job.scheduleVersion},#{job.remindAt},#{job.templateId},#{job.targetState})
        """)
    void add(@Param("job") ReminderDelivery job);

    @Delete("DELETE FROM sb_reminder_delivery WHERE user_id=#{owner} AND record_id=#{record}")
    void remove(@Param("owner") long owner, @Param("record") long record);

    @Select("SELECT status FROM sb_reminder_delivery WHERE user_id=#{owner} AND record_id=#{record} AND remind_at=#{at}")
    Status status(@Param("owner") long owner, @Param("record") long record, @Param("at") LocalDateTime at);

    @Select("SELECT openid FROM sb_user WHERE id=#{owner} AND app_id=#{appId} AND status='ACTIVE'")
    String recipient(@Param("owner") long owner, @Param("appId") String appId);

    @Select("""
        SELECT record_id,user_id,schedule_version,remind_at,template_id,target_state
        FROM sb_reminder_delivery WHERE status='PENDING' AND remind_at BETWEEN #{cutoff} AND #{now}
        ORDER BY remind_at,record_id LIMIT 20
        """)
    List<ReminderDelivery> due(@Param("cutoff") LocalDateTime cutoff, @Param("now") LocalDateTime now);

    @Update("""
        UPDATE sb_reminder_delivery SET status='EXPIRED',finished_at=#{now}
        WHERE status='PENDING' AND remind_at < #{cutoff} ORDER BY remind_at,record_id LIMIT 200
        """)
    void expire(@Param("cutoff") LocalDateTime cutoff, @Param("now") LocalDateTime now);

    @Update("""
        UPDATE sb_reminder_delivery SET status='UNKNOWN',finished_at=#{now}
        WHERE status='SENDING' AND dispatch_started_at < #{cutoff} ORDER BY dispatch_started_at,record_id LIMIT 200
        """)
    void markInterrupted(@Param("cutoff") LocalDateTime cutoff, @Param("now") LocalDateTime now);

    // 只有成功修改这一版本的实例才可向微信发起请求。
    @Update("UPDATE sb_reminder_delivery SET status='SENDING',dispatch_started_at=#{now} WHERE status='PENDING' AND " + SAME_SCHEDULE)
    int start(@Param("job") ReminderDelivery job, @Param("now") LocalDateTime now);

    @Update("UPDATE sb_reminder_delivery SET status=#{status},finished_at=#{now} WHERE status='PENDING' AND " + SAME_SCHEDULE)
    void finishPending(@Param("job") ReminderDelivery job, @Param("status") Status status, @Param("now") LocalDateTime now);

    @Update("UPDATE sb_reminder_delivery SET status=#{status},finished_at=#{now},wx_errcode=#{code,jdbcType=INTEGER} "
        + "WHERE status='SENDING' AND " + SAME_SCHEDULE)
    int finish(@Param("job") ReminderDelivery job, @Param("status") Status status, @Param("code") Integer code,
               @Param("now") LocalDateTime now);
}
