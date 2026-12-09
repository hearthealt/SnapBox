package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.security.AuthScope;
import com.snapbox.service.BackupService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/backup")
public class BackupController {
    private final BackupService backups;
    BackupController(BackupService backups) { this.backups=backups; }

    @GetMapping
    void download(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope, HttpServletResponse response) throws IOException {
        backups.exportZip(scope, bytes -> {
            response.setContentType("application/zip");
            response.setContentLengthLong(bytes);
            response.setHeader("Content-Disposition", "attachment; filename=snapbox-backup.zip");
            response.setHeader("X-Content-Type-Options", "nosniff");
            return response.getOutputStream();
        });
    }

    @PostMapping(path="/restore", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    ApiResponse<BackupService.Restored> restore(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
        @RequestPart("file") MultipartFile file, HttpServletRequest request) throws IOException {
        try (var input=file.getInputStream()) { return ApiResponse.ok(request,backups.restoreZip(scope,input)); }
    }
}
