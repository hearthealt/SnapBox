package com.snapbox.exception;

import org.springframework.http.HttpStatus;

/** 可安全返回给客户端的业务异常，不携带 SQL、凭据或上游明细。 */
public final class ApiProblem extends RuntimeException {
    private final HttpStatus status;
    private final int code;

    public ApiProblem(HttpStatus status, int code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    HttpStatus status() { return status; }
    public int code() { return code; }

    public static ApiProblem badRequest(String message) {
        return new ApiProblem(HttpStatus.BAD_REQUEST, 40001, message);
    }

    public static ApiProblem badCursor() {
        return new ApiProblem(HttpStatus.BAD_REQUEST, 40002, "列表游标无效或已过期，请刷新列表");
    }

    public static ApiProblem unauthorized() {
        return new ApiProblem(HttpStatus.UNAUTHORIZED, 40100, "请重新登录");
    }

    public static ApiProblem notFound() {
        return new ApiProblem(HttpStatus.NOT_FOUND, 40400, "记录不存在");
    }

    public static ApiProblem idempotencyConflict(String message) {
        return new ApiProblem(HttpStatus.CONFLICT, 40902, message);
    }

    public static ApiProblem invalidInput(String message) {
        return new ApiProblem(HttpStatus.UNPROCESSABLE_ENTITY, 42200, message);
    }

    public static ApiProblem unavailable() {
        return new ApiProblem(HttpStatus.SERVICE_UNAVAILABLE, 50300, "服务暂不可用，请稍后重试");
    }
}
