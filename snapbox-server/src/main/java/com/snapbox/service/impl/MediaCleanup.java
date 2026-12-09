package com.snapbox.service.impl;

import com.snapbox.mapper.AttachmentMapper;
import com.snapbox.mapper.RecordMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.storage.LocalMediaStorage;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 只清理数据库已退休的文件以及到期的暂存，不扫描并删除目录中的未知文件。 */
@Component
class MediaCleanup {
    private static final Logger log=LoggerFactory.getLogger(MediaCleanup.class);
    private final AttachmentMapper media;
    private final RecordMapper records;
    private final UserMapper users;
    private final LocalMediaStorage storage;
    private final Clock clock;
    private final TransactionTemplate tx;
    MediaCleanup(AttachmentMapper media,RecordMapper records,UserMapper users,LocalMediaStorage storage,Clock clock,PlatformTransactionManager transactions) {
        this.media=media; this.records=records; this.users=users; this.storage=storage; this.clock=clock; tx=new TransactionTemplate(transactions);
    }

    @Scheduled(initialDelay=45_000,fixedDelay=60_000)
    public void sweep() {
        var now=LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
        for (var candidate : records.expired(now)) {
            tx.executeWithoutResult(status->{
                if (users.lockId(candidate.userId())==null) return;
                var current=records.lock(candidate.userId(),candidate.id());
                if (current!=null && current.deletedAt()!=null && current.purgeAfter()!=null && !current.purgeAfter().isAfter(now)) {
                    media.retireRecord(candidate.userId(),candidate.id());
                    records.purge(candidate.userId(),candidate.id());
                }
            });
        }
        media.expire(now);
        for (var row : media.pendingCleanup()) {
            try {
                storage.delete(row.storedPath()); storage.delete(row.thumbPath()); media.cleaned(row.id(),now.plusDays(7));
            } catch (Exception e) { log.warn("附件清理将重试 id={} errorType={}",row.id(),e.getClass().getSimpleName()); }
        }
        for (String path : media.queued(now)) {
            try { storage.delete(path); media.unqueue(path); }
            catch (Exception e) { log.warn("已退休的媒体清理将重试 errorType={}",e.getClass().getSimpleName()); }
        }
        media.prune(now);
    }
}
