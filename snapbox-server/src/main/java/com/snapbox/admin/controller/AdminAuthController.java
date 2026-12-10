package com.snapbox.admin.controller;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.snapbox.admin.security.AdminWebSecurity;
import com.snapbox.admin.service.AdminAccounts;
import com.snapbox.common.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/admin-api/v1/auth")
public class AdminAuthController {
    private final AdminAccounts accounts;
    private final AdminWebSecurity security;
    record Login(String username,@JsonProperty(access=JsonProperty.Access.WRITE_ONLY) String password) {
        @Override public String toString() { return "Login[redacted]"; }
    }
    record Identity(String username,String role) {}
    record SignedIn(Identity user,String csrfToken) {}

    public AdminAuthController(AdminAccounts accounts,AdminWebSecurity security) { this.accounts=accounts; this.security=security; }

    @GetMapping("/csrf") ApiResponse<Map<String,String>> csrf(HttpServletRequest request) {
        return ApiResponse.ok(request,Map.of("csrfToken",security.token(request)));
    }
    @PostMapping("/login") ApiResponse<SignedIn> login(@RequestBody Login form,HttpServletRequest request,HttpServletResponse response) {
        var principal=accounts.login(form.username(),form.password(),ApiResponse.requestId(request));
        return ApiResponse.ok(request,new SignedIn(view(principal),security.signIn(request,response,principal)));
    }
    @GetMapping("/me") ApiResponse<Identity> me(@RequestAttribute(AdminWebSecurity.PRINCIPAL) AdminAccounts.Principal principal,
            HttpServletRequest request) { return ApiResponse.ok(request,view(principal)); }
    @PostMapping("/logout") ApiResponse<Map<String,Boolean>> logout(@RequestAttribute(AdminWebSecurity.PRINCIPAL) AdminAccounts.Principal principal,
            HttpServletRequest request,HttpServletResponse response) {
        security.signOut(request,response,principal);
        return ApiResponse.ok(request,Map.of("accepted",true));
    }
    private static Identity view(AdminAccounts.Principal p) { return new Identity(p.username(),p.role()); }
}
