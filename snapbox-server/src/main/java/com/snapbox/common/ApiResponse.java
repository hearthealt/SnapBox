package com.snapbox.common;

import jakarta.servlet.http.HttpServletRequest;

/** API 的统一响应；请求编号由服务端生成，用来定位问题。 */
public record ApiResponse<T>(int code, String message, T data, String requestId) {
    public static final String REQUEST_ID = ApiResponse.class.getName() + ".requestId";

    public static <T> ApiResponse<T> ok(HttpServletRequest request, T data) {
        return new ApiResponse<>(0, "success", data, requestId(request));
    }

    public static String requestId(HttpServletRequest request) {
        return (String) request.getAttribute(REQUEST_ID);
    }
}
