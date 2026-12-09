package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.RecordDtos.*;
import com.snapbox.security.AuthScope;
import com.snapbox.service.RecordService;
import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

/** 标签、搜索、站内提醒、回收站和本人数据导出。 */
@RestController
@RequestMapping("/api/v1")
public class OrganizationController {
    private final RecordService records;
    OrganizationController(RecordService records) { this.records=records; }

    @GetMapping("/search")
    ApiResponse<Page> search(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@RequestParam MultiValueMap<String,String> query,HttpServletRequest request) {
        return ApiResponse.ok(request,RecordController.list(records,scope,query,true));
    }

    @GetMapping("/trash/records")
    ApiResponse<TrashPage> trash(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@RequestParam MultiValueMap<String,String> query,HttpServletRequest request) {
        RecordController.validateQuery(query,Set.of("limit","cursor"));
        return ApiResponse.ok(request,records.trashPage(scope,RecordController.limit(query.getFirst("limit")),query.getFirst("cursor")));
    }

    @GetMapping("/reminders")
    ApiResponse<List<Summary>> reminders(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,HttpServletRequest request) {
        return ApiResponse.ok(request,records.reminders(scope));
    }

    @GetMapping("/tags")
    ApiResponse<List<Tag>> tags(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,HttpServletRequest request) {
        return ApiResponse.ok(request,records.tags(scope));
    }

    @PostMapping("/tags")
    ApiResponse<Tag> add(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@RequestBody TagName input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.saveTag(scope,null,input.name()));
    }

    @PutMapping("/tags/{id}")
    ApiResponse<Tag> rename(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,
            @RequestBody TagName input,HttpServletRequest request) {
        return ApiResponse.ok(request,records.saveTag(scope,RecordController.parseId(id),input.name()));
    }

    @DeleteMapping("/tags/{id}")
    ApiResponse<Map<String,Boolean>> delete(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,@PathVariable("id") String id,HttpServletRequest request) {
        records.deleteTag(scope,RecordController.parseId(id));
        return ApiResponse.ok(request,Map.of("deleted",true));
    }

    @GetMapping("/export")
    ResponseEntity<Map<String,Object>> export(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope) {
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON)
            .header("Content-Disposition","attachment; filename=snapbox-export.json").body(records.export(scope));
    }
}
