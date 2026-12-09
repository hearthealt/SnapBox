package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.AttachmentDtos;
import com.snapbox.dto.RecordDtos;
import com.snapbox.exception.ApiProblem;
import com.snapbox.security.AuthScope;
import com.snapbox.service.AttachmentService;
import com.snapbox.service.RecordService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.dao.DataAccessException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/attachments")
public class AttachmentController {
    private static final Logger log = LoggerFactory.getLogger(AttachmentController.class);
    private final AttachmentService attachments;
    private final RecordService records;
    AttachmentController(AttachmentService attachments, RecordService records) { this.attachments=attachments; this.records=records; }

    @PostMapping(path="/upload",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    ApiResponse<AttachmentDtos.Staged> upload(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account,
            @RequestPart("file") MultipartFile file, @RequestParam("uploadKey") String key,
            @RequestParam(name="kind",defaultValue="image") String kind,
            @RequestParam(name="durationMs",required=false) Integer duration,
            @RequestParam(name="checkDuplicate",defaultValue="false") boolean checkDuplicate, HttpServletRequest request) throws IOException {
        AttachmentDtos.Staged staged;
        try (var input=file.getInputStream()) { staged=attachments.upload(account,key,kind,duration,input); }
        if (checkDuplicate && "STAGED".equals(staged.status())) {
            // 对单个纯媒体附件随回执返回同一账号的重复提示，避免小程序再等一次 HTTP。
            try {
                var matches=records.duplicates(account,new RecordDtos.DuplicateCheck("",List.of(staged.id())));
                staged=new AttachmentDtos.Staged(staged.id(),staged.status(),staged.expiresAt(),matches);
            } catch (ApiProblem | DataAccessException | TransactionException error) {
                // 附件已经暂存成功，提示失败不能让已上传的附件丢失回执。
                log.debug("单附件重复提示暂不可用 requestId={}",request.getAttribute(ApiResponse.REQUEST_ID));
            }
        }
        return ApiResponse.ok(request,staged);
    }

    @GetMapping("/{id}/content")
    ResponseEntity<Resource> content(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account,
            @PathVariable("id") String id, @RequestParam(name="variant",defaultValue="original") String variant) {
        var file=attachments.content(account,RecordController.parseId(id),variant);
        return ResponseEntity.ok().header("X-Content-Type-Options","nosniff").contentType(MediaType.parseMediaType(file.mimeType()))
            .body(new FileSystemResource(file.file()));
    }

    @DeleteMapping("/{id}")
    ApiResponse<java.util.Map<String,Boolean>> cancel(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account,
            @PathVariable("id") String id, HttpServletRequest request) {
        attachments.cancel(account,RecordController.parseId(id));
        return ApiResponse.ok(request,java.util.Map.of("accepted",true));
    }
}
