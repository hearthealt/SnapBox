package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.AttachmentDtos;
import com.snapbox.security.AuthScope;
import com.snapbox.service.AttachmentService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/attachments")
public class AttachmentController {
    private final AttachmentService attachments;
    AttachmentController(AttachmentService attachments) { this.attachments=attachments; }

    @PostMapping(path="/upload",consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    ApiResponse<AttachmentDtos.Staged> upload(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope account,
            @RequestPart("file") MultipartFile file, @RequestParam("uploadKey") String key,
            @RequestParam(name="kind",defaultValue="image") String kind,
            @RequestParam(name="durationMs",required=false) Integer duration, HttpServletRequest request) throws IOException {
        try (var input=file.getInputStream()) { return ApiResponse.ok(request,attachments.upload(account,key,kind,duration,input)); }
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
