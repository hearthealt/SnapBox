package com.snapbox.admin.controller;

import com.snapbox.admin.mapper.AdminRecordMapper.Summary;
import com.snapbox.admin.mapper.AdminStatsMapper.Page;
import com.snapbox.admin.security.AdminWebSecurity;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.admin.service.AdminRecords;
import com.snapbox.common.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/admin-api/v1/records")
public class AdminRecordsController {
    private final AdminRecords records;
    public AdminRecordsController(AdminRecords records) { this.records=records; }

    // 搜索条件放在请求体里，不把私有内容关键词写进访问日志的 URL。
    @PostMapping(path="/search",consumes=MediaType.APPLICATION_JSON_VALUE,produces=MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<Page<Summary>> search(@RequestBody AdminRecords.Search query,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,records.search(query,principal,ApiResponse.requestId(request)));
    }
    @GetMapping(path="/{id}",produces=MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<AdminRecords.Detail> detail(@PathVariable("id") long id,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,records.detail(id,principal,ApiResponse.requestId(request)));
    }
    @GetMapping("/{id}/attachments/{attachmentId}/content")
    ResponseEntity<Resource> media(@PathVariable("id") long id,@PathVariable("attachmentId") long attachmentId,
            @RequestParam(name="variant",defaultValue="original") String variant,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        var file=records.media(id,attachmentId,variant,principal,ApiResponse.requestId(request));
        return ResponseEntity.ok().contentType(file.type()).cacheControl(CacheControl.noStore())
            .header("Cross-Origin-Resource-Policy","same-origin")
            .body(new FileSystemResource(file.path()));
    }
}
