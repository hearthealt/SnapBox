package com.snapbox.controller;

import com.snapbox.common.ApiResponse;
import com.snapbox.dto.AuthDtos;
import com.snapbox.security.AuthScope;
import com.snapbox.security.BearerTokens;
import com.snapbox.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 将登录和资料接口的 HTTP 请求转交给认证服务。 */
@RestController
@RequestMapping("/api/v1")
public class AuthController {
    private final AuthService auth;

    AuthController(AuthService auth) {
        this.auth = auth;
    }

    @PostMapping(path = "/auth/wechat", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<AuthDtos.Login> login(@RequestBody AuthDtos.LoginRequest body, HttpServletRequest request) {
        return ApiResponse.ok(request, auth.login(body));
    }

    @PostMapping("/auth/logout")
    ApiResponse<AuthDtos.Logout> logout(@RequestAttribute(BearerTokens.ATTRIBUTE) String token, HttpServletRequest request) {
        return ApiResponse.ok(request, auth.logout(token));
    }

    @PostMapping(path = "/user/deletion", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<AuthDtos.AccountDeletion> deleteAccount(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @RequestBody AuthDtos.LoginRequest proof, HttpServletRequest request) {
        return ApiResponse.ok(request, auth.deleteAccount(scope, proof));
    }

    @GetMapping("/user/profile")
    ApiResponse<AuthDtos.Profile> profile(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope, HttpServletRequest request) {
        return ApiResponse.ok(request, auth.profile(scope));
    }

    @GetMapping("/user/profile/avatar")
    org.springframework.http.ResponseEntity<org.springframework.core.io.Resource> avatar(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope) {
        return org.springframework.http.ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options","nosniff").body(new org.springframework.core.io.FileSystemResource(auth.avatar(scope)));
    }

    @PostMapping(path = "/user/profile", consumes = MediaType.APPLICATION_JSON_VALUE)
    ApiResponse<AuthDtos.Profile> editNickname(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @RequestBody AuthDtos.ProfileEdit body, HttpServletRequest request) {
        return ApiResponse.ok(request, auth.updateProfile(scope, body.nickname(), body.zoneId(), null));
    }

    @PostMapping(path = "/user/profile", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ApiResponse<AuthDtos.Profile> editAvatar(@RequestAttribute(AuthScope.ATTRIBUTE) AuthScope scope,
            @RequestPart("avatar") MultipartFile avatar, @RequestParam(name = "nickname", required = false) String nickname,
            @RequestParam(name = "zoneId", required = false) String zoneId, HttpServletRequest request) throws IOException {
        try (var file = avatar.getInputStream()) {
            return ApiResponse.ok(request, auth.updateProfile(scope, nickname, zoneId, file));
        }
    }
}
