package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.RecordDtos.*;
import com.snapbox.exception.ApiProblem;
import com.snapbox.security.AuthScope;
import com.snapbox.service.RecordService;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.time.*;
import java.util.Map;
import java.util.Set;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/records")
public class RecordController {
    private static final Set<String> LIST_PARAMS=Set.of("limit","cursor","keyword","contentType","status","favorite","tagId","startAt","endAt");
    static final String VERSION="X-Record-Version";
    private final RecordService records;
    RecordController(RecordService records) { this.records=records; }

    @PostMapping(consumes=MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<ApiResponse<Created>> create(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @RequestHeader("Idempotency-Key") String key,@RequestBody CreateRequest input,HttpServletRequest request) {
        var result=records.create(scope,key,input);
        var body=ApiResponse.ok(request,result.data());
        return result.replayed()?ResponseEntity.ok(body):ResponseEntity.created(URI.create("/api/v1/records/"+result.data().id())).body(body);
    }

    @PostMapping(path="/batch",consumes=MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<BatchResult> batch(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@RequestBody BatchChange input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.batch(scope,input));
    }

    @PostMapping(path="/duplicates",consumes=MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<java.util.List<Duplicate>> duplicates(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @RequestBody DuplicateCheck input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.duplicates(scope,input));
    }

    @GetMapping("/{id}")
    ApiResponse<Detail> detail(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,HttpServletRequest request) {
        return ApiResponse.ok(request,records.detail(scope,parseId(id)));
    }

    @GetMapping
    ApiResponse<Page> list(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@RequestParam MultiValueMap<String,String> query,HttpServletRequest request) {
        return ApiResponse.ok(request,list(records,scope,query,false));
    }

    static Page list(RecordService records,AuthScope scope,MultiValueMap<String,String> query,boolean searching) {
        validateQuery(query,LIST_PARAMS);
        String word=query.getFirst("keyword"), favorite=query.getFirst("favorite"),tag=query.getFirst("tagId");
        if (searching && word==null || word!=null && (word.strip().isEmpty() || word.codePointCount(0,word.length())>100)) {
            throw ApiProblem.badRequest("请输入 1 至 100 个字符的搜索词");
        }
        if (favorite!=null && !Set.of("true","false").contains(favorite)) throw ApiProblem.badRequest("收藏筛选无效");
        var start=date(query.getFirst("startAt")); var end=date(query.getFirst("endAt"));
        if (start!=null && end!=null && !end.isAfter(start)) throw ApiProblem.badRequest("日期范围无效");
        return records.list(scope,limit(query.getFirst("limit")),query.getFirst("cursor"),new Filter(
            number(query.getFirst("contentType"),7),number(query.getFirst("status"),2),favorite==null?null:Boolean.valueOf(favorite),
            tag==null?null:parseId(tag),word==null?null:word.strip(),start,end));
    }

    @PutMapping("/{id}")
    ApiResponse<Detail> edit(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,@RequestBody CreateRequest input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.edit(scope,parseId(id),version(version),input));
    }

    @PutMapping("/{id}/status")
    ApiResponse<Detail> status(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,@RequestBody StatusChange input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.status(scope,parseId(id),version(version),input.status()));
    }

    @PutMapping("/{id}/favorite")
    ApiResponse<Detail> favorite(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,@RequestBody FavoriteChange input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.favorite(scope,parseId(id),version(version),input.favorite()));
    }

    @PutMapping("/{id}/reminder")
    ApiResponse<Detail> remind(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,@RequestBody ReminderChange input,HttpServletRequest request) {
        if (input.remindAt()==null) throw ApiProblem.badRequest("缺少提醒时间");
        return ApiResponse.ok(request,records.reminder(scope,parseId(id),version(version),input.remindAt(),input.wechatTemplateId(),input.repeat()));
    }

    @DeleteMapping("/{id}/reminder")
    ApiResponse<Detail> clearReminder(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,HttpServletRequest request) {
        return ApiResponse.ok(request,records.reminder(scope,parseId(id),version(version),null,null,null));
    }

    @GetMapping("/{id}/attachments")
    ApiResponse<Map<String,?>> attachments(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,HttpServletRequest request) {
        return ApiResponse.ok(request,Map.of("items",records.detail(scope,parseId(id)).attachments()));
    }

    @DeleteMapping("/{id}")
    ApiResponse<TrashItem> trash(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,HttpServletRequest request) {
        return ApiResponse.ok(request,records.trash(scope,parseId(id),version(version)));
    }

    @PutMapping("/{id}/restore")
    ApiResponse<Detail> restore(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestHeader(VERSION) String version,HttpServletRequest request) {
        return ApiResponse.ok(request,records.restore(scope,parseId(id),version(version)));
    }

    @DeleteMapping("/{id}/permanent")
    ResponseEntity<ApiResponse<Map<String,Boolean>>> purge(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @PathVariable("id") String id,@RequestHeader(VERSION) String version,HttpServletRequest request) {
        records.purge(scope,parseId(id),version(version));
        return ResponseEntity.accepted().body(ApiResponse.ok(request,Map.of("accepted",true)));
    }

    static void validateQuery(MultiValueMap<String,String> query,Set<String> keys) {
        for (var field : query.entrySet()) {
            if (!keys.contains(field.getKey())) throw ApiProblem.badRequest("不支持该筛选项");
            if (field.getValue().size()!=1) {
                if (field.getKey().equals("cursor")) throw ApiProblem.badCursor();
                throw ApiProblem.badRequest("筛选项不能重复");
            }
        }
    }
    static int limit(String value) {
        if (value==null) return 20;
        if (!value.matches("[1-9][0-9]?") || Integer.parseInt(value)>50) throw ApiProblem.badRequest("limit 必须为 1 到 50");
        return Integer.parseInt(value);
    }
    static long parseId(String value) {
        try { if (value!=null && value.matches("[1-9][0-9]{0,18}")) return Long.parseLong(value); }
        catch (NumberFormatException ignored) { /* 超过 BIGINT。 */ }
        throw ApiProblem.badRequest("编号无效");
    }
    private static int version(String value) {
        long parsed=parseId(value);
        if (parsed>Integer.MAX_VALUE) throw ApiProblem.badRequest("记录版本无效");
        return (int)parsed;
    }
    private static Integer number(String value,int max) {
        if (value==null) return null;
        if (value.length()!=1 || value.charAt(0)<'0' || value.charAt(0)>'0'+max) throw ApiProblem.badRequest("筛选值无效");
        return value.charAt(0)-'0';
    }
    private static LocalDateTime date(String value) {
        if (value==null) return null;
        try {
            var time=LocalDateTime.ofInstant(Instant.parse(value),ZoneOffset.UTC);
            if (time.getYear()>=1970 && time.getYear()<=9999) return time;
        } catch (DateTimeException ignored) { /* 用统一提示。 */ }
        throw ApiProblem.badRequest("日期格式无效");
    }
}
