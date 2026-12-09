package com.snapbox.security;

import com.snapbox.exception.ApiProblem;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Enumeration;
import java.util.regex.Pattern;
import org.springframework.http.HttpHeaders;

public final class BearerTokens {
    public static final String ATTRIBUTE = "snapbox.auth.bearer";
    private static final Pattern TOKEN_SHAPE = Pattern.compile("[A-Za-z0-9_-]{43}");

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
        if (!TOKEN_SHAPE.matcher(token).matches()) throw ApiProblem.unauthorized();
        return token;
    }
}
