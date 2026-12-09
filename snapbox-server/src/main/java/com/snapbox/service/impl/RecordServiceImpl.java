package com.snapbox.service.impl;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.dto.RecordDtos.*;
import com.snapbox.entity.*;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.wechat.WechatReminderPolicy;
import com.snapbox.mapper.*;
import com.snapbox.security.AuthScope;
import com.snapbox.service.AttachmentService;
import com.snapbox.service.RecordService;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecordServiceImpl implements RecordService {
    private final RecordMapper records;
    private final IdempotencyMapper receipts;
    private final UserMapper users;
    private final TagMapper tags;
    private final AttachmentMapper media;
    private final AttachmentService attachments;
    private final ObjectMapper json;
    private final RecordCursors cursors;
    private final Clock clock;
    private final ReminderDeliveryMapper deliveries;
    private final WechatReminderPolicy reminders;

    RecordServiceImpl(RecordMapper records,IdempotencyMapper receipts,UserMapper users,TagMapper tags,
                      AttachmentMapper media,AttachmentService attachments,ObjectMapper json,RecordCursors cursors,Clock clock,
                      ReminderDeliveryMapper deliveries,WechatReminderPolicy reminders) {
        this.records=records; this.receipts=receipts; this.users=users; this.tags=tags; this.media=media;
        this.attachments=attachments; this.json=json; this.cursors=cursors; this.clock=clock; this.deliveries=deliveries; this.reminders=reminders;
    }

    @Override @Transactional
    public CreateResult create(AuthScope scope,String rawKey,CreateRequest input) {
        String key=canonicalKey(rawKey);
        long owner=scope.userId();
        UserAccount account=lockAccount(owner);
        RecordDraft draft=RecordDraft.from(input,account.zoneId());
        byte[] digest=draft.digest();
        var now=now();
        var receipt=receipts.receipt(owner,key);
        if (receipt!=null) {
            if (!receipt.expiresAt().isAfter(now)) throw ApiProblem.idempotencyConflict("提交编号已过期，请先核对原记录");
            if (!MessageDigest.isEqual(receipt.digest(),digest)) throw ApiProblem.idempotencyConflict("同一提交编号不能用于不同内容");
            var existing=records.visible(owner,receipt.recordId());
            if (existing==null) throw ApiProblem.idempotencyConflict("原记录已不可访问，不会重复创建");
            return new CreateResult(created(existing),true);
        }
        records.insert(parameters(owner,draft,now));
        long id=records.insertedId();
        attachments.bind(owner,id,draft.attachments(),now);
        linkTags(owner,id,draft.tags());
        receipts.remember(owner,key,digest,id,now,now.plusHours(24));
        return new CreateResult(created(visible(owner,id)),false);
    }

    @Override @Transactional(readOnly=true)
    public Detail detail(AuthScope scope,long id) { return detailOf(scope,visible(scope.userId(),id)); }

    @Override
    public Page list(AuthScope scope,int limit,String cursor,Filter filter) {
        checkLimit(limit);
        long owner=scope.userId();
        String domain="records:"+filter.cursorScope();
        var after=cursor==null?null:cursors.read(owner,cursor,domain);
        var rows=records.page(owner,after==null?null:after.time(),after==null?0:after.id(),limit+1,filter);
        var page=rows.subList(0,Math.min(rows.size(),limit));
        var last=rows.size()>limit?page.getLast():null;
        var snapshot=clock.instant();
        return new Page(page.stream().map(row->summary(row,snapshot)).toList(),
            last==null?null:cursors.next(owner,last.createdAt(),last.id(),domain));
    }

    @Override @Transactional
    public Detail edit(AuthScope scope,long id,int version,CreateRequest body) {
        long owner=scope.userId();
        var row=versioned(owner,id,version,false);
        List<String> mediaIds=body.attachmentIds()==null?media.bound(owner,id).stream().map(a->Long.toString(a.id())).toList():body.attachmentIds();
        List<String> tagIds=body.tagIds()==null?strings(tags.ids(owner,id)):body.tagIds();
        var draft=RecordDraft.from(new CreateRequest(body.title(),body.content(),body.note(),row.sourceType(),body.zoneId(),
            tagIds,mediaIds,body.recognitionOverride()==null?jsonNode(row.overrideJson()):body.recognitionOverride(),body.contentType()),row.zoneId());
        var now=now();
        attachments.bind(owner,id,draft.attachments(),now);
        linkTags(owner,id,draft.tags());
        records.edit(id,parameters(owner,draft,now));
        return detailOf(scope,visible(owner,id));
    }

    @Override @Transactional
    public Detail favorite(AuthScope scope,long id,int version,Boolean value) {
        if (value==null) throw ApiProblem.badRequest("请指定收藏状态");
        long owner=scope.userId();
        var row=versioned(owner,id,version,false);
        if (row.favorite()!=value) records.favorite(owner,id,value,now());
        return detailOf(scope,visible(owner,id));
    }

    @Override @Transactional
    public Detail status(AuthScope scope,long id,int version,Integer value) {
        if (value==null || value<0 || value>2) throw ApiProblem.badRequest("处理状态无效");
        long owner=scope.userId();
        var row=versioned(owner,id,version,false);
        if (row.status()==2 && value==1) throw conflict("请先取消归档");
        if (row.status()!=value) {
            records.status(owner,id,value,now());
            if (value!=0) deliveries.remove(owner,id);
        }
        return detailOf(scope,visible(owner,id));
    }

    @Override @Transactional
    public BatchResult batch(AuthScope scope,BatchChange input) {
        boolean archive="archive".equals(input.action());
        var requested=input.records();
        if ((!archive && !"trash".equals(input.action())) || requested==null || requested.isEmpty() || requested.size()>50
            || requested.stream().anyMatch(item-> item==null || item.version()==null || item.version()<1)) {
            throw ApiProblem.badRequest("请选择 1 至 50 条记录及批量操作");
        }
        var ids=RecordDraft.ids(requested.stream().map(BatchTarget::id).toList(),50,"记录");
        var versions=new TreeMap<Long,Integer>();
        for (int i=0;i<ids.size();i++) versions.put(ids.get(i),requested.get(i).version());
        long owner=scope.userId();
        lockAccount(owner);
        // 先验证同一账号的全部版本再改动，任一记录失效时整批不生效。
        var selected=new ArrayList<RecordRow>(versions.size());
        versions.forEach((id,version)->selected.add(requireVersion(owner,id,version,false)));
        var now=now();
        int updated=0;
        for (var row : selected) {
            if (archive && row.status()==2) continue;
            if (archive) records.status(owner,row.id(),2,now);
            else records.trash(owner,row.id(),now,now.plusDays(30));
            deliveries.remove(owner,row.id());
            updated++;
        }
        return new BatchResult(updated);
    }

    @Override @Transactional(readOnly=true)
    public List<Duplicate> duplicates(AuthScope scope,DuplicateCheck input) {
        String text=RecordDraft.text(input.content(),10_000,"正文");
        long owner=scope.userId();
        if (text.codePoints().anyMatch(cp->!Character.isWhitespace(cp) && !Character.isSpaceChar(cp))) {
            return records.sameText(owner,text);
        }
        var ids=RecordDraft.ids(input.attachmentIds(),10,"附件");
        if (ids.isEmpty()) return List.of();
        var now=now();
        var files=new ArrayList<AttachmentRow>(ids.size());
        for (long id : ids) {
            var staged=media.staged(owner,id,now);
            if (staged==null) throw ApiProblem.notFound();
            files.add(staged);
        }
        return records.sameMedia(owner,files,files.size());
    }

    @Override @Transactional
    public Detail reminder(AuthScope scope,long id,int version,Instant at,String wechatTemplateId,String requestedRepeat) {
        long owner=scope.userId();
        var account=lockAccount(owner);
        var row=requireVersion(owner,id,version,false);
        String repeat=at==null?"once":ReminderRecurrence.repeat(requestedRepeat);
        String zone="once".equals(repeat)?null:ReminderRecurrence.zone(account.zoneId()).getId();
        var now=now();
        if (at!=null) at=at.truncatedTo(ChronoUnit.MILLIS);
        if (at!=null && (row.status()!=0 || !at.isAfter(instant(now)) || at.isAfter(instant(now.plusYears(5))))) {
            throw ApiProblem.invalidInput("待处理记录的提醒时间须在未来五年内");
        }
        var due=at==null?null:LocalDateTime.ofInstant(at,ZoneOffset.UTC);
        // 微信投递只对应这次显式订阅的首次提醒，不因站内循环而重新入队。
        records.remind(owner,id,due,repeat,zone,now);
        deliveries.remove(owner,id);
        String configured=reminders.templateFor(scope.appId());
        if (due!=null && configured!=null && configured.equals(wechatTemplateId)) {
            deliveries.add(new ReminderDelivery(id,owner,row.version()+1,due,configured,reminders.targetState()));
        }
        return detailOf(scope,visible(owner,id));
    }

    @Override @Transactional
    public TrashItem trash(AuthScope scope,long id,int version) {
        long owner=scope.userId();
        var row=versioned(owner,id,version,false);
        var now=now();
        records.trash(owner,id,now,now.plusDays(30));
        deliveries.remove(owner,id);
        return new TrashItem(Long.toString(id),row.title(),version+1,instant(now),instant(now.plusDays(30)));
    }

    @Override
    public TrashPage trashPage(AuthScope scope,int limit,String cursor) {
        checkLimit(limit);
        long owner=scope.userId();
        var after=cursor==null?null:cursors.read(owner,cursor,"trash");
        var rows=records.trashPage(owner,now(),after==null?null:after.time(),after==null?0:after.id(),limit+1);
        var page=rows.subList(0,Math.min(rows.size(),limit));
        var last=rows.size()>limit?page.getLast():null;
        return new TrashPage(page.stream().map(row->new TrashItem(Long.toString(row.id()),row.title(),row.version(),
            instant(row.deletedAt()),instant(row.purgeAfter()))).toList(),last==null?null:cursors.next(owner,last.deletedAt(),last.id(),"trash"));
    }

    @Override @Transactional
    public Detail restore(AuthScope scope,long id,int version) {
        long owner=scope.userId();
        versioned(owner,id,version,true);
        records.restore(owner,id,now());
        return detailOf(scope,visible(owner,id));
    }

    @Override @Transactional
    public void purge(AuthScope scope,long id,int version) {
        long owner=scope.userId();
        versioned(owner,id,version,true);
        attachments.retireRecord(owner,id);
        records.purge(owner,id);
    }

    @Override
    public List<Summary> reminders(AuthScope scope) {
        var snapshot=clock.instant();
        return records.reminders(scope.userId()).stream().map(row->summary(row,snapshot))
            .sorted(Comparator.comparing(Summary::remindAt).thenComparing(Summary::id)).toList();
    }

    @Override
    public List<Tag> tags(AuthScope scope) { return tags.list(scope.userId()).stream().map(RecordServiceImpl::tag).toList(); }

    @Override @Transactional
    public Tag saveTag(AuthScope scope,Long id,String input) {
        long owner=scope.userId();
        lockAccount(owner);
        String name=Normalizer.normalize(RecordDraft.text(input,32,"标签名"),Normalizer.Form.NFKC).strip();
        if (name.isBlank() || name.codePointCount(0,name.length())>32 || name.codePoints().anyMatch(Character::isISOControl)) {
            throw ApiProblem.invalidInput("标签名应为 1 到 32 个字符");
        }
        try {
            if (id==null) {
                if (tags.list(owner).size()>=100) throw ApiProblem.invalidInput("最多创建 100 个标签");
                tags.create(owner,name);
                return new Tag(Long.toString(records.insertedId()),name);
            }
            if (tags.byId(owner,id)==null) throw ApiProblem.notFound();
            tags.rename(owner,id,name);
            return new Tag(Long.toString(id),name);
        } catch (DuplicateKeyException e) { throw conflict("同名标签已存在"); }
    }

    @Override @Transactional
    public void deleteTag(AuthScope scope,long id) {
        long owner=scope.userId(); lockAccount(owner);
        if (tags.remove(owner,id)!=1) throw ApiProblem.notFound();
    }

    @Override @Transactional(readOnly=true)
    public Map<String,Object> export(AuthScope scope) {
        long owner=scope.userId();
        var rows=records.exportRows(owner);
        if (rows.size()>500) throw ApiProblem.invalidInput("当前每次最多导出 500 条记录");
        var output=new ArrayList<Map<String,Object>>();
        for (var r : rows) {
            var item=new LinkedHashMap<String,Object>();
            item.put("id",Long.toString(r.id())); item.put("title",r.title()); item.put("content",text(r.content()));
            item.put("note",text(r.note())); item.put("createdAt",instant(r.createdAt())); item.put("remindAt",instant(r.remindAt()));
            item.put("contentType",r.contentType()); item.put("favorite",r.favorite()); item.put("status",r.status());
            item.put("tagIds",strings(tags.ids(owner,r.id())));
            item.put("attachments",media.bound(owner,r.id()).stream().map(a->Map.of("id",Long.toString(a.id()),"kind",a.kind(),"mimeType",a.mimeType())).toList());
            output.add(item);
        }
        return Map.of("version",1,"exportedAt",clock.instant(),"tags",tags(scope),"records",output);
    }

    private RecordRow versioned(long owner,long id,int version,boolean deleted) {
        lockAccount(owner);
        return requireVersion(owner,id,version,deleted);
    }
    private RecordRow requireVersion(long owner,long id,int version,boolean deleted) {
        var row=records.lock(owner,id);
        if (row==null || row.purgeRequestedAt()!=null || deleted!=(row.deletedAt()!=null)
            || deleted && (row.purgeAfter()==null || !row.purgeAfter().isAfter(now()))) throw ApiProblem.notFound();
        if (row.version()!=version) throw new ApiProblem(HttpStatus.CONFLICT,40901,"记录已更新，请重新加载");
        return row;
    }
    private UserAccount lockAccount(long owner) {
        var account=users.lockActive(owner);
        if (account==null) throw ApiProblem.unauthorized();
        return account;
    }
    private RecordRow visible(long owner,long id) {
        var row=records.visible(owner,id);
        if (row==null) throw ApiProblem.notFound();
        return row;
    }
    private RecordInsert parameters(long owner,RecordDraft draft,LocalDateTime now) {
        int type=draft.contentType();
        if (draft.chosenType()==null && type==0 && !draft.attachments().isEmpty()) {
            type=draft.attachments().stream().map(id->media.owned(owner,id)).anyMatch(a->a!=null && "image".equals(a.kind()))?6:7;
        }
        return new RecordInsert(owner,draft.title(),draft.content(),draft.note(),draft.sourceType(),type,draft.zoneId(),
            jsonString(draft.recognized()),jsonString(draft.override()),now);
    }
    private Detail detailOf(AuthScope scope,RecordRow r) {
        long owner=scope.userId();
        var files=attachments.forRecord(owner,r.id());
        String content=text(r.content());
        var deliveryStatus=r.remindAt()==null?null:deliveries.status(owner,r.id(),r.remindAt());
        var first=instant(r.remindAt());
        var slots=ReminderRecurrence.slots(first,r.reminderRepeat(),r.reminderZone(),clock.instant());
        return new Detail(Long.toString(r.id()),r.title(),r.contentType(),r.status(),r.favorite(),RecordDraft.firstCodePoints(content.strip(),120),
            files.size(),r.version(),instant(r.createdAt()),content,text(r.note()),r.zoneId(),jsonNode(r.recognized()),jsonNode(r.overrideJson()),
            strings(tags.ids(owner,r.id())),files.stream().map(a->a.id()).toList(),instant(r.updatedAt()),slots.next(),files,
            r.status()==0?reminders.templateFor(scope.appId()):null,deliveryStatus,
            first==null?null:r.reminderRepeat(),r.reminderZone(),"once".equals(r.reminderRepeat())?null:first,slots.last());
    }
    private void linkTags(long owner,long record,List<Long> ids) {
        for (long id : ids) if (tags.byId(owner,id)==null) throw ApiProblem.notFound();
        tags.clear(owner,record);
        for (long id : ids) tags.link(owner,record,id);
    }
    private static List<String> strings(List<Long> ids) { return ids.stream().map(id->Long.toString(id)).toList(); }
    private static Summary summary(RecordSummaryRow r,Instant now) {
        var slots=ReminderRecurrence.slots(instant(r.remindAt()),r.reminderRepeat(),r.reminderZone(),now);
        return new Summary(Long.toString(r.id()),r.title(),r.contentType(),r.status(),r.favorite(),r.excerpt(),r.attachmentCount(),
            r.version(),instant(r.createdAt()),r.coverId()==null?null:AttachmentServiceImpl.path(r.coverId(),true),
            slots.next(),r.remindAt()==null?null:r.reminderRepeat(),slots.last());
    }
    private static Created created(RecordRow r) { return new Created(Long.toString(r.id()),r.title(),r.contentType(),r.status(),r.version(),instant(r.createdAt())); }
    private static Tag tag(TagMapper.TagRow r) { return new Tag(Long.toString(r.id()),r.name()); }
    private String jsonString(Map<String,String> data) {
        try { return data.isEmpty()?null:json.writeValueAsString(data); } catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private com.fasterxml.jackson.databind.JsonNode jsonNode(String data) {
        if (data==null) return null;
        try { return json.readTree(data); } catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    private static ApiProblem conflict(String text) { return new ApiProblem(HttpStatus.CONFLICT,40904,text); }
    private static String text(String value) { return value==null?"":value; }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant().truncatedTo(ChronoUnit.MILLIS),ZoneOffset.UTC); }
    private static Instant instant(LocalDateTime value) { return value==null?null:value.toInstant(ZoneOffset.UTC); }
    private static void checkLimit(int limit) { if (limit<1 || limit>50) throw ApiProblem.badRequest("limit 必须为 1 到 50"); }
    private static String canonicalKey(String key) {
        try { if (key!=null && UUID.fromString(key).toString().equals(key)) return key; }
        catch (IllegalArgumentException ignored) { /* 不回显提交编号。 */ }
        throw ApiProblem.badRequest("Idempotency-Key 必须是 UUID");
    }
}
