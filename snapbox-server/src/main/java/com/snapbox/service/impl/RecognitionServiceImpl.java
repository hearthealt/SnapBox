package com.snapbox.service.impl;

import com.snapbox.dto.RecognitionDtos.Item;
import com.snapbox.entity.AttachmentText;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.recognition.LocalMediaText;
import com.snapbox.mapper.RecognitionMapper;
import com.snapbox.mapper.RecordMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.AuthScope;
import com.snapbox.service.RecognitionService;
import com.snapbox.storage.LocalMediaStorage;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecognitionServiceImpl implements RecognitionService {
    private static final Logger log = LoggerFactory.getLogger(RecognitionServiceImpl.class);
    private static final Set<String> RETRYABLE = Set.of("NONE", "EMPTY", "FAILED");
    private final RecognitionMapper jobs;
    private final RecordMapper records;
    private final UserMapper users;
    private final LocalMediaText engine;
    private final LocalMediaStorage storage;
    private final Clock clock;
    private final AtomicBoolean running = new AtomicBoolean();

    RecognitionServiceImpl(RecognitionMapper jobs,RecordMapper records,UserMapper users,
            LocalMediaText engine,LocalMediaStorage storage,Clock clock) {
        this.jobs=jobs; this.records=records; this.users=users; this.engine=engine; this.storage=storage; this.clock=clock;
    }

    @Override @Transactional(readOnly=true)
    public List<Item> list(AuthScope account, long recordId) {
        if (records.visible(account.userId(),recordId)==null) throw ApiProblem.notFound();
        return jobs.list(account.userId(),recordId).stream().map(this::item).toList();
    }

    @Override @Transactional
    public Item enqueue(AuthScope account,long recordId,long attachmentId) {
        long owner = account.userId();
        if (users.lockActive(owner)==null) throw ApiProblem.unauthorized();
        var row=jobs.get(owner,recordId,attachmentId);
        if (row==null) throw ApiProblem.notFound();
        if (RETRYABLE.contains(row.status())) {
            if (!engine.available(row.kind())) throw ApiProblem.unavailable();
            if (jobs.queued(owner)>=16) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42900,"等待识别的附件过多");
            if (jobs.enqueue(owner,recordId,attachmentId,now())==0) throw ApiProblem.notFound();
            row=new AttachmentText(row.id(),row.kind(),"PENDING",null);
        }
        return item(row);
    }

    @Scheduled(initialDelay=2_500,fixedDelay=2_500)
    public void schedule() {
        boolean image=engine.available("image"), voice=engine.available("voice");
        if ((!image && !voice) || !running.compareAndSet(false,true)) return;
        // 单实例最多一个进程；不占提醒调度线程，数据库租约防止旧任务完成时覆盖新结果。
        Thread.ofVirtual().start(() -> {
            try { processNext(image,voice); }
            catch (RuntimeException e) { log.warn("附件识别调度未完成 reason={}",e.getClass().getSimpleName()); }
            finally { running.set(false); }
        });
    }

    void processNext(boolean image, boolean voice) {
        var now=now();
        var stale=now.minusMinutes(4);
        var task=jobs.next(stale,image,voice);
        if (task==null) return;
        String run=UUID.randomUUID().toString();
        if (jobs.claim(task.id(),run,now,stale)!=1) return;
        String text;
        try {
            text=engine.read(task.kind(),storage.read(task.storedPath()));
        } catch (Exception e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            String reason = e instanceof LocalMediaText.EngineFailure failure ? failure.reason() : e.getClass().getSimpleName();
            log.warn("附件识别失败 attachmentId={} kind={} reason={}",task.id(),task.kind(),reason);
            jobs.finish(task.id(),run,"FAILED",null,now());
            return;
        }
        // 删除或移除附件后，晚到结果不能再被写入。
        jobs.finish(task.id(),run,text.isBlank()?"EMPTY":"READY",text.isBlank()?null:text,now());
    }

    private Item item(AttachmentText row) {
        return new Item(Long.toString(row.id()),row.kind(),row.status(),row.text(),engine.available(row.kind()));
    }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC); }
}
