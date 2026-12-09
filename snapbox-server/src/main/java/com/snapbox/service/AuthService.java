package com.snapbox.service;

import com.snapbox.dto.AuthDtos;
import com.snapbox.security.AuthScope;
import java.io.InputStream;

/** 登录和个人会话相关用例。 */
public interface AuthService {
    AuthDtos.Login login(AuthDtos.LoginRequest request);

    /** 校验当前会话和账号状态，供私有接口确定访问范围。 */
    AuthScope authenticate(String token);

    AuthDtos.Profile profile(AuthScope scope);

    AuthDtos.Profile updateProfile(AuthScope scope, String nickname, String zoneId, InputStream avatar);

    java.nio.file.Path avatar(AuthScope scope);

    AuthDtos.Logout logout(String token);

    AuthDtos.AccountDeletion deleteAccount(AuthScope scope, AuthDtos.LoginRequest proof);
}
