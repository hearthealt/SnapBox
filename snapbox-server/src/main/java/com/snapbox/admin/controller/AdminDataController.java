package com.snapbox.admin.controller;

import com.snapbox.admin.mapper.AdminStatsMapper.Audit;
import com.snapbox.admin.mapper.AdminStatsMapper.Page;
import com.snapbox.admin.mapper.AdminStatsMapper.User;
import com.snapbox.admin.security.AdminWebSecurity;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.admin.service.AdminData;
import com.snapbox.common.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(path="/admin-api/v1",produces="application/json")
public class AdminDataController {
    private final AdminData data;
    public AdminDataController(AdminData data) { this.data=data; }

    @GetMapping("/overview") ApiResponse<AdminData.Overview> overview(@RequestParam(defaultValue="14") int days,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,data.overview(days));
    }
    @GetMapping("/storage") ApiResponse<AdminData.Storage> storage(@RequestParam(defaultValue="0") int days,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,data.storage(days));
    }
    @GetMapping("/operations") ApiResponse<AdminData.Operations> operations(
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,data.operations());
    }
    @GetMapping("/users") ApiResponse<Page<User>> users(@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
            @RequestParam(required=false) String id,@RequestParam(required=false) String status,@RequestParam(required=false) String nickname,
            @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required=false) @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,data.users(page,size,id,status,nickname,from,to,principal));
    }
    @GetMapping(path="/users/{id}/avatar",produces=MediaType.IMAGE_JPEG_VALUE)
    ResponseEntity<Resource> avatar(@PathVariable("id") long id,@RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore())
            .header("Cross-Origin-Resource-Policy","same-origin")
            .body(new FileSystemResource(data.avatar(id,principal)));
    }
    @GetMapping("/audit") ApiResponse<Page<Audit>> audit(@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="20") int size,
            @RequestParam(required=false) String action,@RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,data.audit(page,size,action));
    }
}
