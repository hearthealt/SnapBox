package com.snapbox.service.impl;

import com.snapbox.entity.ReminderDelivery;
import com.snapbox.entity.ReminderDelivery.Status;
import com.snapbox.integration.wechat.WechatReminderClient;
import com.snapbox.integration.wechat.WechatReminderPolicy;
import com.snapbox.mapper.RecordMapper;
import com.snapbox.mapper.ReminderDeliveryMapper;
import com.snapbox.mapper.UserMapper;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
public class ReminderDispatch {
    private static final Logger log = LoggerFactory.getLogger(ReminderDispatch.class);
    private static final int LATE_MINUTES = 15;
    private final ReminderDeliveryMapper deliveries;
    private final UserMapper users;
    private final RecordMapper records;
    private final WechatReminderPolicy policy;
    private final WechatReminderClient wechat;
    private final Clock clock;
    private final TransactionTemplate tx;

    public ReminderDispatch(ReminderDeliveryMapper deliveries, UserMapper users, RecordMapper records, WechatReminderPolicy policy,
                     WechatReminderClient wechat, Clock clock, PlatformTransactionManager transactions) {
        this.deliveries=deliveries; this.users=users; this.records=records; this.policy=policy;
        this.wechat=wechat; this.clock=clock; this.tx=new TransactionTemplate(transactions);
    }

    @Scheduled(initialDelay=15_000, fixedDelay=15_000)
    public void sweep() {
        var now = now();
        // 进程异常退出后不接管已经认领的发送，避免重复消费授权。
        deliveries.markInterrupted(now.minusMinutes(2), now);
        if (!policy.enabled()) {
            deliveries.expire(now, now);
            return;
        }
        var cutoff = now.minusMinutes(LATE_MINUTES);
        deliveries.expire(cutoff, now);
        var jobs = deliveries.due(cutoff, now);
        if (jobs.isEmpty()) return;
        var dispatch = wechat.prepare();
        for (var job : jobs) {
            if (!policy.enabled()) return;
            var recipient = tx.execute(status -> claim(job));
            if (recipient == null || !deliveries.stillSending(job)) continue;
            // SENDING 已提交。仅已发起的请求可能与用户取消/改期交错，不能保证撤回。
            var result = dispatch.send(recipient.openId(), job.templateId(), job.targetState(), job.recordId(),
                job.remindAt(), recipient.zone());
            deliveries.finish(job, result.status(), result.errorCode(), now());
            if (result.status() != Status.SENT) {
                log.warn("微信提醒未确认发送 recordId={} scheduleVersion={} status={} wxCode={}",
                    job.recordId(), job.scheduleVersion(), result.status(), result.errorCode());
            }
        }
    }

    private Recipient claim(ReminderDelivery job) {
        if (!policy.enabled()) return null;
        // 与记录写入使用相同加锁顺序：账号 → 记录 → 投递版本。
        var account = users.lockActive(job.userId());
        var row = account == null ? null : records.lock(job.userId(), job.recordId());
        var now = now();
        if (job.remindAt().isBefore(now.minusMinutes(LATE_MINUTES))) {
            deliveries.finishPending(job, Status.EXPIRED, now);
            return null;
        }
        if (job.remindAt().isAfter(now)) return null;
        if (row == null || row.status() != 0 || row.deletedAt() != null || row.purgeRequestedAt() != null
            || !job.remindAt().equals(row.remindAt()) || !job.templateId().equals(policy.templateFor(account.appId()))
            || !job.targetState().equals(policy.targetState())) {
            deliveries.finishPending(job, Status.FAILED, now);
            return null;
        }
        String openId = deliveries.recipient(job.userId(), account.appId());
        if (openId == null) {
            deliveries.finishPending(job, Status.FAILED, now);
            return null;
        }
        // 时区变化仅改变消息中的时间显示，不改原预约的绝对时刻。
        ZoneId zone = ZoneId.of(account.zoneId());
        return deliveries.start(job, now) == 1 ? new Recipient(openId, zone) : null;
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant().truncatedTo(ChronoUnit.MILLIS), ZoneOffset.UTC);
    }
    private record Recipient(String openId, ZoneId zone) {}
}
