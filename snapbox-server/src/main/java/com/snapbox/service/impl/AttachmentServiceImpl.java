package com.snapbox.service.impl;

import com.snapbox.config.runtime.RuntimeConfigService;
import com.snapbox.dto.AttachmentDtos;
import com.snapbox.entity.AttachmentRow;
import com.snapbox.exception.ApiProblem;
import com.snapbox.mapper.AttachmentMapper;
import com.snapbox.mapper.UserMapper;
import com.snapbox.security.AuthScope;
import com.snapbox.service.AttachmentService;
import com.snapbox.storage.LocalMediaStorage;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AttachmentServiceImpl implements AttachmentService {
    private static final long OWNER_QUOTA = 512L*1024*1024;
    private final Semaphore decoders = new Semaphore(2, true);
    private final AttachmentMapper rows;
    private final UserMapper users;
    private final LocalMediaStorage storage;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final RuntimeConfigService runtime;

    AttachmentServiceImpl(AttachmentMapper rows, UserMapper users, LocalMediaStorage storage, Clock clock,
                          PlatformTransactionManager transactions, RuntimeConfigService runtime) {
        this.runtime=runtime;
        this.rows=rows; this.users=users; this.storage=storage; this.clock=clock; tx=new TransactionTemplate(transactions);
    }

    @Override
    public AttachmentDtos.Staged upload(AuthScope account, String rawKey, String kind, Integer duration, InputStream file) {
        var settings = runtime.current().settings();
        if (!settings.uploadsEnabled()) throw new ApiProblem(HttpStatus.SERVICE_UNAVAILABLE,50303,"新附件上传已暂停");
        String key = key(rawKey);
        if (!decoders.tryAcquire()) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42900,"文件处理中，请稍后重试");
        try {
            var image = UploadMedia.read(kind, duration, file, settings.imageMiB(), settings.voiceMiB());
            long owner = account.userId();
            var now = now();
            // 先提交带路径的预留行，再写本地文件；写到一半进程退出也能按表清理。
            var reservation = tx.execute(status -> {
                lock(owner);
                var old = rows.forUpload(owner,key);
                if (old != null) {
                    if (!kind.equals(old.kind()) || !MessageDigest.isEqual(old.digest(), image.digest())) {
                        throw ApiProblem.idempotencyConflict("同一上传编号不能换文件");
                    }
                    if ("BOUND".equals(old.status()) || ("STAGED".equals(old.status()) && old.expiresAt().isAfter(now))) {
                        return new Reservation(old, false);
                    }
                    if ("UPLOADING".equals(old.status()) && old.expiresAt().isAfter(now)) {
                        throw new ApiProblem(HttpStatus.CONFLICT,40903,"文件上传处理中，请稍后重试");
                    }
                    if (!"FAILED".equals(old.status()) || !old.expiresAt().isAfter(now)
                            || rows.transition(owner,old.id(),"FAILED","UPLOADING")!=1) throw unavailableAttachment();
                    return new Reservation(old,true);
                }
                long bytes=image.full().length+(image.thumb()==null?0:image.thumb().length);
                if (rows.usage(owner)+bytes>OWNER_QUOTA) throw ApiProblem.invalidInput("文件空间不足，请先清理收纳");
                String full=storage.key("image".equals(kind)?"images":"audio", image.extension(), clock.instant());
                String thumb=image.thumb()==null?null:storage.key("thumbs","jpg",clock.instant());
                rows.reserve(new AttachmentRow(0,owner,null,key,image.digest(),kind,full,thumb,image.mime(),bytes,
                    image.width(),image.height(),image.duration(),"UPLOADING",now.plusHours(24)),now);
                return new Reservation(rows.forUpload(owner,key),true);
            });
            if (reservation==null) throw ApiProblem.unavailable();
            var row=reservation.row;
            if (reservation.write) {
                // 文件已解码到内存。只在本地落盘期间持锁，注销不能在清理附件行后留下晚写入的文件。
                boolean stored = Boolean.TRUE.equals(tx.execute(status -> {
                    lock(owner);
                    var current=rows.owned(owner,row.id());
                    if (current==null || !"UPLOADING".equals(current.status()) || !current.expiresAt().isAfter(now())) {
                        throw unavailableAttachment();
                    }
                    try {
                        storage.write(row.storedPath(),image.full());
                        if (row.thumbPath()!=null) storage.write(row.thumbPath(),image.thumb());
                    } catch (IOException e) {
                        rows.transition(owner,row.id(),"UPLOADING","FAILED");
                        return false;
                    }
                    if (rows.transition(owner,row.id(),"UPLOADING","STAGED")!=1) throw unavailableAttachment();
                    return true;
                }));
                if (!stored) throw ApiProblem.unavailable();
            }
            return new AttachmentDtos.Staged(Long.toString(row.id()), "BOUND".equals(row.status())?"BOUND":"STAGED",
                row.expiresAt()==null?null:row.expiresAt().toInstant(ZoneOffset.UTC));
        } finally { decoders.release(); }
    }

    @Override @Transactional
    public void cancel(AuthScope account, long id) {
        lock(account.userId());
        var row=rows.owned(account.userId(), id);
        if (row==null) throw ApiProblem.notFound();
        if ("BOUND".equals(row.status()) || "UPLOADING".equals(row.status())) throw unavailableAttachment();
        if (!"DELETED".equals(row.status()) && !"DELETING".equals(row.status())) rows.retire(account.userId(),id);
    }

    @Override
    public List<AttachmentDtos.Item> forRecord(long owner, long record) {
        return rows.bound(owner,record).stream().map(a -> new AttachmentDtos.Item(Long.toString(a.id()),a.kind(),a.mimeType(),
            a.sizeBytes(),a.widthPx(),a.heightPx(),a.durationMs(), path(a.id(),false), a.thumbPath()==null?null:path(a.id(),true))).toList();
    }

    // 调用方已锁账号，附件验证、绑定与记录写入位于同一个事务。
    @Override
    public void bind(long owner, long record, List<Long> ids, LocalDateTime now) {
        int images=0, voices=0;
        for (long id : ids) {
            var row=rows.owned(owner,id);
            if (row==null) throw ApiProblem.notFound();
            if (!("STAGED".equals(row.status()) && row.expiresAt().isAfter(now))
                && !("BOUND".equals(row.status()) && row.recordId()!=null && row.recordId()==record)) throw unavailableAttachment();
            if ("image".equals(row.kind())) images++; else voices++;
        }
        if (images>9 || voices>1) throw ApiProblem.invalidInput("每条最多 9 张图片和 1 段语音");
        for (var previous : rows.bound(owner,record)) if (!ids.contains(previous.id())) rows.retire(owner,previous.id());
        for (int i=0;i<ids.size();i++) rows.bind(owner,ids.get(i),record,i);
    }

    @Override
    public void retireRecord(long owner, long record) { rows.retireRecord(owner,record); }

    @Override
    public FilePart content(AuthScope account, long id, String variant) {
        if (!"thumb".equals(variant) && !"original".equals(variant)) throw ApiProblem.badRequest("不支持该预览类型");
        var row=rows.readable(account.userId(),id);
        if (row==null) throw ApiProblem.notFound();
        boolean thumb="thumb".equals(variant);
        return new FilePart(storage.read(thumb?row.thumbPath():row.storedPath()),thumb?(row.thumbPath().endsWith(".png")?"image/png":"image/jpeg"):row.mimeType());
    }

    static String path(long id, boolean thumb) { return "/api/v1/attachments/"+id+"/content"+(thumb?"?variant=thumb":""); }
    private void lock(long owner) { if (users.lockActive(owner)==null) throw ApiProblem.unauthorized(); }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC); }
    private static ApiProblem unavailableAttachment() { return new ApiProblem(HttpStatus.CONFLICT,40904,"附件已过期或不可用，请重新添加"); }
    private static String key(String input) {
        try { if (input!=null && UUID.fromString(input).toString().equals(input)) return input; }
        catch (IllegalArgumentException ignored) { /* 按统一格式报错。 */ }
        throw ApiProblem.badRequest("uploadKey 必须为 UUID");
    }
    private record Reservation(AttachmentRow row, boolean write) {}
}
