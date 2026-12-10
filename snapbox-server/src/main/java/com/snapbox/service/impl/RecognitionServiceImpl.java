package com.snapbox.service.impl;

import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.config.runtime.RuntimeSettings;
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
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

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
    private final java.util.function.Supplier<RuntimeSettings> settings;
    private final AtomicBoolean running = new AtomicBoolean();
    private final AtomicBoolean requested = new AtomicBoolean();

    @Autowired
    RecognitionServiceImpl(RecognitionMapper jobs,RecordMapper records,UserMapper users,
            LocalMediaText engine,LocalMediaStorage storage,Clock clock,RuntimeConfigService runtime) {
        this(jobs,records,users,engine,storage,clock,() -> runtime.current().settings());
    }

    RecognitionServiceImpl(RecognitionMapper jobs,RecordMapper records,UserMapper users,
            LocalMediaText engine,LocalMediaStorage storage,Clock clock) {
        this(jobs,records,users,engine,storage,clock,() -> null);
    }

    private RecognitionServiceImpl(RecognitionMapper jobs,RecordMapper records,UserMapper users,
            LocalMediaText engine,LocalMediaStorage storage,Clock clock,java.util.function.Supplier<RuntimeSettings> settings) {
        this.jobs=jobs; this.records=records; this.users=users; this.engine=engine; this.storage=storage; this.clock=clock;
        this.settings=settings;
    }

    @Override @Transactional(readOnly=true)
    public List<Item> list(AuthScope account, long recordId) {
        if (records.visible(account.userId(),recordId)==null) throw ApiProblem.notFound();
        return jobs.list(account.userId(),recordId).stream().map(this::item).toList();
    }

    @Override @Transactional
    public Item enqueue(AuthScope account,long recordId,long attachmentId) {
        var config = settings.get();
        long owner = account.userId();
        if (users.lockActive(owner)==null) throw ApiProblem.unauthorized();
        var row=jobs.get(owner,recordId,attachmentId);
        if (row==null) throw ApiProblem.notFound();
        if (RETRYABLE.contains(row.status())) {
            // 已排队/执行的任务继续，暂停开关只拦截新的识别请求。
            if (config != null && ("image".equals(row.kind()) ? !config.ocrEnabled() : !config.voiceEnabled())) {
                throw new ApiProblem(HttpStatus.SERVICE_UNAVAILABLE,50302,"这类新识别请求已暂停");
            }
            if (!engine.available(row.kind())) throw ApiProblem.unavailable();
            if (jobs.queued(owner)>=16) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42900,"等待识别的附件过多");
            if (jobs.enqueue(owner,recordId,attachmentId,now())==0) throw ApiProblem.notFound();
            row=new AttachmentText(row.id(),row.kind(),"PENDING",null);
            // 提交后其他连接才能读到 PENDING，事务回滚时不唤醒识别。
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCommit() { wake(); }
                });
            } else wake();
        }
        return item(row);
    }

    @Scheduled(initialDelay=2_500,fixedDelay=2_500)
    public void schedule() {
        // 定时扫描仅作重启恢复、异常兜底；正常请求由提交回调直接唤醒。
        if (!running.get()) wake();
    }

    private void wake() {
        requested.set(true);
        runIfIdle();
    }

    private void runIfIdle() {
        if (!running.compareAndSet(false,true)) return;
        // 同一实例串行处理，避免 OCR/语音互抢 CPU；有积压时连续领取，不等下一轮扫描。
        Thread.ofVirtual().name("snapbox-recognition").start(() -> {
            requested.set(false);
            try {
                boolean image=engine.available("image"), voice=engine.available("voice");
                if (!image && !voice) return;
                for (int i=0;i<32;i++) if (!processNext(image,voice)) return;
                requested.set(true);
            }
            catch (RuntimeException e) { log.warn("附件识别调度未完成 reason={}",e.getClass().getSimpleName()); }
            finally {
                running.set(false);
                // 防止空队列检查与新事务提交同时发生时漏掉唤醒。
                if (requested.get()) runIfIdle();
            }
        });
    }

    private boolean processNext(boolean image, boolean voice) {
        var now=now();
        var stale=now.minusMinutes(4);
        var task=jobs.next(stale,image,voice);
        if (task==null) return false;
        String run=UUID.randomUUID().toString();
        if (jobs.claim(task.id(),run,now,stale)!=1) return false;
        long queueMs=task.queuedAt()==null?0:Math.max(0,Duration.between(task.queuedAt(),now).toMillis());
        long start=System.nanoTime();
        String text=null, status, reason=null;
        try {
            text=engine.read(task.kind(),storage.read(task.storedPath()));
            status=text.isBlank()?"EMPTY":"READY";
        } catch (Exception e) {
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            status="FAILED";
            reason=e instanceof LocalMediaText.EngineFailure failure ? failure.reason() : e.getClass().getSimpleName();
        }
        // 删除或移除附件后，晚到结果不能再被写入。
        long engineMs=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start);
        if (jobs.finish(task.id(),run,status,"READY".equals(status)?text:null,now())==1) {
            if (reason==null) log.info("附件识别完成 attachmentId={} kind={} status={} queueMs={} engineMs={}",
                task.id(),task.kind(),status,queueMs,engineMs);
            else log.warn("附件识别失败 attachmentId={} kind={} queueMs={} engineMs={} reason={}",
                task.id(),task.kind(),queueMs,engineMs,reason);
        }
        return !Thread.currentThread().isInterrupted();
    }

    private Item item(AttachmentText row) {
        return new Item(Long.toString(row.id()),row.kind(),row.status(),row.text(),engine.available(row.kind()));
    }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC); }
}
