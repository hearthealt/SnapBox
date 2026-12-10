package com.snapbox.admin.controller;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.snapbox.admin.security.AdminWebSecurity;
import com.snapbox.admin.service.AdminAccounts.Principal;
import com.snapbox.admin.service.AdminSettings;
import com.snapbox.common.ApiResponse;
import com.snapbox.config.runtime.RuntimeConfigService.Revision;
import com.snapbox.config.runtime.RuntimeSettings;
import com.snapbox.exception.ApiProblem;
import com.snapbox.integration.wechat.WechatReminderClient.Verification;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(path="/admin-api/v1/settings",produces="application/json")
public class AdminSettingsController {
    private final AdminSettings settings;

    record Check(String appId,String templateId,
            @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String appSecret,
            @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String password) {
        @Override public String toString() { return "Check[redacted]"; }
    }
    record Publish(String expectedVersion,RuntimeSettings settings,String appId,
            @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String appSecret,
            @JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String password) {
        @Override public String toString() { return "Publish[redacted]"; }
    }
    record Rollback(String expectedVersion,String version,@JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String password) {
        @Override public String toString() { return "Rollback[redacted]"; }
    }

    public AdminSettingsController(AdminSettings settings) { this.settings=settings; }

    @GetMapping ApiResponse<AdminSettings.View> view(@RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,
            HttpServletRequest request) { return ApiResponse.ok(request,settings.view()); }

    @GetMapping("/history") ApiResponse<List<Revision>> history(@RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,
            HttpServletRequest request) { return ApiResponse.ok(request,settings.history()); }

    @PostMapping(path="/wechat/verify",consumes="application/json") ApiResponse<Verification> verify(@RequestBody Check form,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,settings.verify(principal,form.password(),form.appId(),form.appSecret(),form.templateId(),ApiResponse.requestId(request)));
    }
    @PostMapping(path="/publish",consumes="application/json") ApiResponse<AdminSettings.View> publish(@RequestBody Publish form,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        return ApiResponse.ok(request,settings.publish(principal,form.password(),form.expectedVersion(),form.settings(),form.appId(),
            form.appSecret(),null,ApiResponse.requestId(request)));
    }
    @PostMapping(path="/rollback",consumes="application/json") ApiResponse<AdminSettings.View> rollback(@RequestBody Rollback form,
            @RequestAttribute(AdminWebSecurity.PRINCIPAL) Principal principal,HttpServletRequest request) {
        if (form.version()==null || form.version().isBlank()) throw ApiProblem.badRequest("缺少回退目标版本");
        return ApiResponse.ok(request,settings.publish(principal,form.password(),form.expectedVersion(),null,null,null,
            form.version(),ApiResponse.requestId(request)));
    }
}
