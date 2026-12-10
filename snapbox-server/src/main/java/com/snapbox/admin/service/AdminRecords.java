package com.snapbox.admin.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.snapbox.admin.mapper.AdminRecordMapper;
import com.snapbox.admin.mapper.AdminRecordMapper.Attachment;
import com.snapbox.admin.mapper.AdminRecordMapper.Summary;
import com.snapbox.admin.mapper.AdminStatsMapper.Page;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.exception.ApiProblem;
import com.snapbox.storage.LocalMediaStorage;
import java.nio.file.Path;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 跨账号读取只给管理者，独立于小程序本人访问，不构造或代签用户会话。 */
@Service
public class AdminRecords {
    public static final String VIEW_RECORDS="VIEW_RECORDS", VIEW_RECORD="VIEW_RECORD", VIEW_ATTACHMENT="VIEW_ATTACHMENT";
    private static final Map<String,Integer> SOURCES=Map.of("text",0,"image",1,"voice",2);
    private static final Set<String> STATUSES=Set.of("ACTIVE","DONE","ARCHIVED","TRASH");
    private static final ZoneId BEIJING=ZoneId.of("Asia/Shanghai");
    private final AdminRecordMapper records;
    private final AdminAccounts accounts;
    private final ObjectMapper json;
    private final LocalMediaStorage storage;
    private final Clock clock;

    public record Search(Integer page,Integer size,String keyword,String source,String status,LocalDate from,LocalDate to) {}
    public record Detail(Summary record,String content,String note,JsonNode recognizedData,JsonNode recognitionOverride,
        String zoneId,String updatedAt,String deletedAt,String purgeAfter,String remindAt,String reminderRepeat,
        String reminderZone,String deliveryStatus,List<String> tags,List<Attachment> attachments) {}
    public record Media(Path path,MediaType type) {}

    public AdminRecords(AdminRecordMapper records,AdminAccounts accounts,ObjectMapper json,LocalMediaStorage storage,Clock clock) {
        this.records=records; this.accounts=accounts; this.json=json; this.storage=storage; this.clock=clock;
    }

    @Transactional
    public Page<Summary> search(Search query,Principal principal,String requestId) {
        ownerOnly(principal);
        if (query==null) throw ApiProblem.badRequest("缺少查询条件");
        int page=query.page()==null?1:query.page(), size=query.size()==null?20:query.size();
        if (page<1 || page>10_000 || size<1 || size>100) throw ApiProblem.badRequest("分页超出范围，请缩小筛选范围");
        if (!validDate(query.from()) || !validDate(query.to()) || query.from()!=null && query.to()!=null && query.from().isAfter(query.to())) {
            throw ApiProblem.badRequest("收纳日期范围无效");
        }
        Integer source=query.source()==null?null:SOURCES.get(query.source());
        if (query.source()!=null && source==null || query.status()!=null && !STATUSES.contains(query.status())) {
            throw ApiProblem.badRequest("不支持该收纳来源或状态");
        }
        String keyword=query.keyword()==null?null:query.keyword().strip();
        if (keyword!=null && keyword.length()>120) throw ApiProblem.badRequest("搜索关键词最多 120 个字符");
        if (keyword!=null && keyword.isEmpty()) keyword=null;
        var result=records.page(page,size,source,query.status(),keyword,utc(query.from()),
            query.to()==null?null:utc(query.to().plusDays(1)),now());
        // 不记录搜索词、标题、昵称或正文。
        accounts.audit(principal.id(),VIEW_RECORDS,"SUCCESS","查看收纳明细列表",requestId);
        return result;
    }

    @Transactional
    public Detail detail(long id,Principal principal,String requestId) {
        ownerOnly(principal);
        requireId(id);
        var item=records.detail(id,now());
        if (item==null) throw ApiProblem.notFound();
        var response=new Detail(item.summary(),item.content(),item.note(),tree(item.recognizedData()),tree(item.recognitionOverride()),
            item.zoneId(),item.updatedAt(),item.deletedAt(),item.purgeAfter(),item.remindAt(),item.reminderRepeat(),
            item.reminderZone(),item.deliveryStatus(),records.tags(id),records.attachments(id));
        accounts.audit(principal.id(),VIEW_RECORD,"SUCCESS","查看收纳详情 #"+id,requestId);
        return response;
    }

    public Media media(long id,long attachment,String variant,Principal principal,String requestId) {
        ownerOnly(principal);
        requireId(id); requireId(attachment);
        boolean thumb="thumb".equals(variant);
        if (!thumb && !"original".equals(variant)) throw ApiProblem.badRequest("不支持该预览类型");
        var file=records.file(id,attachment,now());
        if (file==null) throw ApiProblem.notFound();
        String key=thumb?file.thumbKey():file.originalKey();
        MediaType type=mediaType(file.kind(),key,thumb);
        var path=storage.read(key);
        // 缩略图同样可能包含私密信息；所有附件读取按编号审计，不保存媒体内容和路径。
        accounts.audit(principal.id(),VIEW_ATTACHMENT,"SUCCESS","查看收纳 #"+id+" 的附件 #"+attachment
            +(thumb?"（缩略图）":"（原件）"),requestId);
        return new Media(path,type);
    }

    private static MediaType mediaType(String kind,String key,boolean thumb) {
        if (key!=null && "image".equals(kind) && key.startsWith(thumb?"thumbs/":"images/")) {
            if (key.endsWith(".jpg")) return MediaType.IMAGE_JPEG;
            if (key.endsWith(".png")) return MediaType.IMAGE_PNG;
        }
        if (!thumb && key!=null && "voice".equals(kind) && key.startsWith("audio/") && key.endsWith(".mp3")) {
            return MediaType.parseMediaType("audio/mpeg");
        }
        throw ApiProblem.notFound();
    }
    private JsonNode tree(String value) {
        if (value==null) return null;
        try { return json.readTree(value); }
        catch (JsonProcessingException e) { throw ApiProblem.unavailable(); }
    }
    private static void ownerOnly(Principal principal) {
        if (!principal.owner()) throw new ApiProblem(HttpStatus.FORBIDDEN,40320,"只有管理者可以查看收纳明细");
    }
    private static void requireId(long id) { if (id<1) throw ApiProblem.badRequest("编号无效"); }
    private static boolean validDate(LocalDate day) { return day==null || day.getYear()>=1970 && day.getYear()<=2099; }
    private static LocalDateTime utc(LocalDate day) {
        return day==null?null:day.atStartOfDay(BEIJING).withZoneSameInstant(ZoneOffset.UTC).toLocalDateTime();
    }
    private LocalDateTime now() { return LocalDateTime.ofInstant(clock.instant(),ZoneOffset.UTC); }
}
