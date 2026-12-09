package com.snapbox.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.dto.RecordDtos.CreateRequest;
import com.snapbox.entity.AttachmentRow;
import com.snapbox.entity.RecordInsert;
import com.snapbox.exception.ApiProblem;
import com.snapbox.mapper.*;
import com.snapbox.security.AuthScope;
import com.snapbox.service.BackupService;
import com.snapbox.storage.LocalMediaStorage;
import java.io.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.zip.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class BackupServiceImpl implements BackupService {
    private static final String FORMAT = "snapbox-collection";
    private static final String MANIFEST = "manifest.json", COMPLETE = "complete.json";
    private static final int JSON_LIMIT = 1024 * 1024;
    private static final long MEDIA_QUOTA = 512L * 1024 * 1024;
    private final Semaphore capacity = new Semaphore(2, true);
    private final BackupMapper backup;
    private final RecordMapper records;
    private final TagMapper tags;
    private final UserMapper users;
    private final AttachmentMapper attachments;
    private final LocalMediaStorage storage;
    private final ObjectMapper json;
    private final Clock clock;
    private final TransactionTemplate tx, journal;

    BackupServiceImpl(BackupMapper backup, RecordMapper records, TagMapper tags, UserMapper users,
        AttachmentMapper attachments, LocalMediaStorage storage, ObjectMapper json, Clock clock, PlatformTransactionManager manager) {
        this.backup=backup; this.records=records; this.tags=tags; this.users=users; this.attachments=attachments;
        this.storage=storage; this.json=json; this.clock=clock;
        tx=new TransactionTemplate(manager);
        journal=new TransactionTemplate(manager);
        journal.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    record Manifest(String format, Integer version, Instant exportedAt, List<String> tags) {}
    record Completion(Integer records, Integer attachments) {}
    record Medium(String kind, String mime, Integer durationMs, String text) {
        String extension() {
            if ("image".equals(kind) && Integer.valueOf(0).equals(durationMs)) {
                if ("image/jpeg".equals(mime)) return "jpg";
                if ("image/png".equals(mime)) return "png";
            }
            if ("voice".equals(kind) && "audio/mpeg".equals(mime) && durationMs != null && durationMs >= 300 && durationMs <= 60_000) return "mp3";
            throw invalid();
        }
        int limit() { return ("voice".equals(kind) ? 2 : 10) * 1024 * 1024; }
    }
    record Item(String title, String content, String note, Integer sourceType, Integer contentType, Integer status,
        Boolean favorite, String zoneId, Instant createdAt, Instant updatedAt, Instant remindAt, Instant deletedAt,
        List<String> tags, JsonNode recognitionOverride, List<Medium> media, String reminderRepeat, String reminderZone) {}

    @Override
    public void exportZip(AuthScope scope, Download download) throws IOException {
        acquire();
        Path file = null;
        try {
            file=Files.createTempFile("snapbox-export-", ".zip");
            Path target=file;
            tx.executeWithoutResult(status -> {
                lock(scope.userId());
                try (var zip=new ZipOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                    writeArchive(scope.userId(), zip);
                } catch (IOException e) { throw new UncheckedIOException(e); }
            });
            long size=Files.size(file);
            if (size>MAX_BYTES) throw tooLarge();
            Files.copy(file,download.open(size));
        } finally {
            try { if (file!=null) Files.deleteIfExists(file); } finally { capacity.release(); }
        }
    }

    private void writeArchive(long owner, ZipOutputStream zip) throws IOException {
        LocalDateTime now=local(clock.instant());
        var names=new HashMap<Long,String>();
        var allTags=tags.list(owner);
        for (var tag : allTags) names.put(tag.id(),tag.name());
        var budget=new Budget();
        write(zip,MANIFEST,json.writeValueAsBytes(new Manifest(FORMAT,2,clock.instant(),allTags.stream().map(TagMapper.TagRow::name).toList())),budget);
        long after=0;
        int count=0, files=0;
        for (;;) {
            var page=backup.rows(owner,after,now);
            if (page.isEmpty()) break;
            for (var row : page) {
                int index=++count;
                var source=attachments.bound(owner,row.id());
                var descriptors=source.stream().map(a -> new Medium(a.kind(),a.mimeType(),a.durationMs(),backup.extracted(owner,a.id()))).toList();
                var item=new Item(row.title(),text(row.content()),text(row.note()),row.sourceType(),row.contentType(),row.status(),
                    row.favorite(),row.zoneId(),instant(row.createdAt()),instant(row.updatedAt()),instant(row.remindAt()),instant(row.deletedAt()),
                    tags.ids(owner,row.id()).stream().map(names::get).toList(),row.overrideJson()==null?null:json.readTree(row.overrideJson()),descriptors,row.reminderRepeat(),row.reminderZone());
                write(zip,recordPath(index),json.writeValueAsBytes(item),budget);
                for (int i=0;i<source.size();i++) {
                    var medium=descriptors.get(i);
                    // 附件丢失时不发送半份备份，已经写过的临时归档会清掉。
                    byte[] bytes;
                    try (var input=Files.newInputStream(storage.read(source.get(i).storedPath()))) {
                        bytes=input.readNBytes(medium.limit()+1);
                    } catch (IOException | ApiProblem e) { throw ApiProblem.unavailable(); }
                    if (bytes.length==0 || bytes.length>medium.limit()) throw ApiProblem.unavailable();
                    write(zip,mediaPath(index,i,medium),bytes,budget);
                    files++;
                }
                after=row.id();
            }
        }
        write(zip,COMPLETE,json.writeValueAsBytes(new Completion(count,files)),budget);
    }

    @Override
    public Restored restoreZip(AuthScope scope, InputStream input) throws IOException {
        acquire();
        Path file=null;
        try {
            file=Files.createTempFile("snapbox-restore-", ".zip");
            MessageDigest digest=sha256();
            var inputWithDigest=new DigestInputStream(input,digest);
            try (var out=new BufferedOutputStream(Files.newOutputStream(file))) {
                byte[] block=new byte[64*1024];
                long bytes=0;
                for (int n;(n=inputWithDigest.read(block))!=-1;) {
                    if ((bytes+=n)>MAX_BYTES) throw tooLarge();
                    out.write(block,0,n);
                }
            }
            byte[] hash=digest.digest();
            Path archive=file;
            return tx.execute(status -> {
                var account=lock(scope.userId());
                var receipt=backup.receipt(scope.userId(),hash);
                if (receipt!=null) return receipt;
                // 校验 ZIP 目录；实际解码仍按顺序，只接受规定条目，不解压任意路径。
                try (var directory=new ZipFile(archive.toFile());
                     var zip=new ZipInputStream(new BufferedInputStream(Files.newInputStream(archive)))) {
                    if (directory.size()<2) throw invalid();
                    return restoreArchive(scope.userId(),account.zoneId(),hash,zip,directory.size());
                } catch (IOException | DateTimeException e) { throw invalid(); }
            });
        } finally {
            try { if (file!=null) Files.deleteIfExists(file); } finally { capacity.release(); }
        }
    }

    private Restored restoreArchive(long owner, String zone, byte[] hash, ZipInputStream zip, int zipEntries) throws IOException {
        var budget=new Budget();
        expect(zip,MANIFEST);
        var manifest=json.readValue(read(zip,JSON_LIMIT,budget),Manifest.class);
        if (manifest==null || !FORMAT.equals(manifest.format()) || !(Integer.valueOf(1).equals(manifest.version()) || Integer.valueOf(2).equals(manifest.version())) || manifest.exportedAt()==null
            || manifest.tags()==null || manifest.tags().size()>100) throw invalid();
        var now=local(clock.instant().truncatedTo(ChronoUnit.MILLIS));
        int previousTags=tags.list(owner).size(), addedTags=0;
        var tagIds=new HashMap<String,String>();
        for (String original : manifest.tags()) {
            String name=Normalizer.normalize(RecordDraft.text(original,32,"标签名"),Normalizer.Form.NFKC).strip();
            if (name.isEmpty() || name.codePointCount(0,name.length())>32 || name.codePoints().anyMatch(Character::isISOControl)
                || tagIds.containsKey(original)) throw invalid();
            Long id=backup.tagId(owner,name);
            if (id==null) {
                if (previousTags+addedTags>=100) throw new ApiProblem(HttpStatus.CONFLICT,40904,"恢复后标签超过 100 个，请先整理标签");
                tags.create(owner,name);
                id=records.insertedId(); addedTags++;
            }
            tagIds.put(original,Long.toString(id));
        }
        long used=attachments.usage(owner);
        int count=0, files=0;
        var paths=new ArrayList<String>();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int state) {
                if (state!=STATUS_ROLLED_BACK) return;
                for (var path : paths) try { storage.delete(path); } catch (IOException | RuntimeException ignored) { /* 退休队列继续清理。 */ }
            }
        });
        for (;;) {
            var entry=zip.getNextEntry();
            if (entry==null || entry.isDirectory()) throw invalid();
            if (COMPLETE.equals(entry.getName())) break;
            int index=++count;
            if (!recordPath(index).equals(entry.getName())) throw invalid();
            var item=json.readValue(read(zip,JSON_LIMIT,budget),Item.class);
            if (item==null || item.title()==null || item.content()==null || item.note()==null || item.zoneId()==null || item.sourceType()==null
                || item.contentType()==null || item.status()==null || item.status()<0 || item.status()>2 || item.favorite()==null
                || item.tags()==null || item.tags().size()>12 || item.media()==null || item.media().size()>10
                || item.media().stream().anyMatch(Objects::isNull)) throw invalid();
            long imageCount=item.media().stream().filter(m -> "image".equals(m.kind())).count();
            if (imageCount>9 || item.media().size()-imageCount>1) throw invalid();
            var mapped=new LinkedHashSet<String>();
            for (String name : item.tags()) {
                String id=tagIds.get(name);
                if (id==null) throw invalid();
                mapped.add(id);
            }
            // 用正常创建/编辑的校验约束；此处的附件序号只校验有无正文或媒体，真正的附件 ID 由本库分配。
            var placeholders=java.util.stream.IntStream.rangeClosed(1,item.media().size()).mapToObj(Integer::toString).toList();
            var draft=RecordDraft.from(new CreateRequest(item.title(),item.content(),item.note(),item.sourceType(),item.zoneId(),
                List.copyOf(mapped),placeholders,item.recognitionOverride(),item.contentType()),zone);
            var created=requiredTime(item.createdAt());
            var updated=requiredTime(item.updatedAt());
            var deleted=item.deletedAt()==null?null:requiredTime(item.deletedAt());
            var reminder=item.status()==0 && deleted==null && item.remindAt()!=null ? requiredTime(item.remindAt()) : null;
            String repeat=reminder==null?"once":ReminderRecurrence.repeat(item.reminderRepeat());
            String reminderZone="once".equals(repeat)?null:ReminderRecurrence.zone(item.reminderZone()).getId();
            if (updated.isBefore(created) || deleted!=null && deleted.isBefore(created)) throw invalid();
            backup.restoreRecord(new RecordInsert(owner,draft.title(),draft.content(),draft.note(),draft.sourceType(),draft.contentType(),draft.zoneId(),
                encode(draft.recognized()),encode(draft.override()),created),updated,item.status(),item.favorite(),reminder,deleted,deleted==null?null:now.plusDays(30),repeat,reminderZone);
            long id=records.insertedId();
            for (String tag : mapped) tags.link(owner,id,Long.parseLong(tag));
            for (int i=0;i<item.media().size();i++) {
                var medium=item.media().get(i);
                expect(zip,mediaPath(index,i,medium));
                byte[] bytes=read(zip,medium.limit(),budget);
                var checked=UploadMedia.read(medium.kind(),"voice".equals(medium.kind())?medium.durationMs():null,new ByteArrayInputStream(bytes));
                if (!checked.mime().equals(medium.mime())) throw invalid();
                long size=bytes.length+(checked.thumb()==null?0:checked.thumb().length);
                if ((used+=size)>MEDIA_QUOTA) throw new ApiProblem(HttpStatus.CONFLICT,40904,"空间不足，未恢复任何记录");
                store(owner,id,i,medium,checked,bytes,size,now,paths);
                files++;
            }
        }
        var footer=json.readValue(read(zip,JSON_LIMIT,budget),Completion.class);
        if (footer==null || !Integer.valueOf(count).equals(footer.records()) || !Integer.valueOf(files).equals(footer.attachments())
            || zipEntries!=2+count+files || zip.getNextEntry()!=null) throw invalid();
        // 和业务数据同一事务撤掉临时文件的清理任务、写入幂等回执。
        for (String path : paths) attachments.unqueue(path);
        var result=new Restored(count,files,addedTags,false);
        backup.remember(owner,hash,result,now);
        return result;
    }

    private void store(long owner, long record, int index, Medium medium, UploadMedia checked,
        byte[] bytes, long size, LocalDateTime now, List<String> paths) {
        String key=UUID.randomUUID().toString();
        String full=storage.key("image".equals(medium.kind())?"images":"audio",checked.extension(),clock.instant());
        String thumb=checked.thumb()==null?null:storage.key("thumbs","jpg",clock.instant());
        // 即使恢复时进程中止，已落盘但未提交的原件也有退休任务；提交时在同一事务取消它。
        journal.executeWithoutResult(status -> {
            attachments.queue(full,now.plusDays(1));
            if (thumb!=null) attachments.queue(thumb,now.plusDays(1));
        });
        paths.add(full);
        if (thumb!=null) paths.add(thumb);
        try {
            storage.write(full,bytes);
            if (thumb!=null) storage.write(thumb,checked.thumb());
        } catch (IOException e) { throw ApiProblem.unavailable(); }
        attachments.reserve(new AttachmentRow(0,owner,null,key,checked.digest(),medium.kind(),full,thumb,medium.mime(),size,
            checked.width(),checked.height(),checked.duration(),"UPLOADING",now.plusDays(1)),now);
        long id=records.insertedId();
        attachments.bind(owner,id,record,index);
        if (medium.text()!=null && !medium.text().isBlank()) {
            String text=RecordDraft.text(medium.text(),10_000,"附件识别结果");
            backup.restoreText(owner,id,text,now);
        }
    }

    private com.snapbox.entity.UserAccount lock(long owner) {
        var account=users.lockActive(owner);
        if (account==null) throw ApiProblem.unauthorized();
        return account;
    }
    private void acquire() {
        if (!capacity.tryAcquire()) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42900,"备份处理中，请稍后再试");
    }
    private String encode(Map<String,String> value) throws IOException { return value.isEmpty()?null:json.writeValueAsString(value); }
    private static String recordPath(int index) { return "records/"+index+".json"; }
    private static String mediaPath(int record,int index,Medium media) { return "media/"+record+"-"+(index+1)+"."+media.extension(); }
    private static String text(String value) { return value==null?"":value; }
    private static Instant instant(LocalDateTime value) { return value==null?null:value.toInstant(ZoneOffset.UTC); }
    private static LocalDateTime local(Instant value) { return LocalDateTime.ofInstant(value,ZoneOffset.UTC); }
    private static LocalDateTime requiredTime(Instant value) {
        if (value==null) throw invalid();
        LocalDateTime time=local(value.truncatedTo(ChronoUnit.MILLIS));
        if (time.getYear()<1000 || time.getYear()>9999) throw invalid();
        return time;
    }
    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private static void expect(ZipInputStream zip,String name) throws IOException {
        var entry=zip.getNextEntry();
        if (entry==null || entry.isDirectory() || !name.equals(entry.getName())) throw invalid();
    }
    private static void write(ZipOutputStream zip,String name,byte[] data,Budget budget) throws IOException {
        budget.add(data.length);
        zip.putNextEntry(new ZipEntry(name)); zip.write(data); zip.closeEntry();
    }
    private static byte[] read(ZipInputStream zip,int limit,Budget budget) throws IOException {
        byte[] result=zip.readNBytes(limit+1);
        if (result.length>limit) throw tooLarge();
        budget.add(result.length); zip.closeEntry();
        return result;
    }
    private static ApiProblem tooLarge() { return new ApiProblem(HttpStatus.PAYLOAD_TOO_LARGE,41300,"备份超过大小限制"); }
    private static ApiProblem invalid() { return new ApiProblem(HttpStatus.UNPROCESSABLE_ENTITY,42210,"备份文件不完整或格式不支持"); }
    private static final class Budget {
        private long used;
        void add(int bytes) { if ((used+=bytes)>MAX_BYTES) throw tooLarge(); }
    }
}
