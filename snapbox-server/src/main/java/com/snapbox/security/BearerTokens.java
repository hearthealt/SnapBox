package com.snapbox.security;

import com.snapbox.exception.ApiProblem;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Enumeration;
import org.springframework.http.HttpHeaders;

public final class BearerTokens {
    public static final String ATTRIBUTE = "snapbox.auth.bearer";

    private BearerTokens() {}

    // 只接受一个标准 Bearer 请求头，不从 URL、Cookie 或表单读令牌。
    public static String require(HttpServletRequest request) {
        Enumeration<String> values = request.getHeaders(HttpHeaders.AUTHORIZATION);
        if (values == null || !values.hasMoreElements()) throw ApiProblem.unauthorized();
        String header = values.nextElement();
        if (values.hasMoreElements() || !header.regionMatches(true, 0, "Bearer ", 0, 7)) {
            throw ApiProblem.unauthorized();
        }
        String token = header.substring(7);
        if (!SessionTokens.valid(token)) throw ApiProblem.unauthorized();
        return token;
    }
}
