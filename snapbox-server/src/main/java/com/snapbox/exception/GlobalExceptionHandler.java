package com.snapbox.exception;

import com.snapbox.common.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
class GlobalExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ApiProblem.class)
    ResponseEntity<ApiResponse<Void>> expected(ApiProblem e, HttpServletRequest request) {
        return reply(e.status(), e.code(), e.getMessage(), request);
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, ServletRequestBindingException.class,
        MissingServletRequestPartException.class, MultipartException.class, org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    ResponseEntity<ApiResponse<Void>> invalid(HttpServletRequest request) {
        return reply(HttpStatus.BAD_REQUEST, 40001, "请求字段或请求头无效", request);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    ResponseEntity<ApiResponse<Void>> uploadTooLarge(HttpServletRequest request) {
        return reply(HttpStatus.PAYLOAD_TOO_LARGE, 41300, "文件超过大小限制", request);
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    ResponseEntity<ApiResponse<Void>> mediaType(HttpServletRequest request) {
        return reply(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 41500, "请求内容类型不支持", request);
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    ResponseEntity<ApiResponse<Void>> method(HttpServletRequest request) {
        return reply(HttpStatus.METHOD_NOT_ALLOWED, 40001, "请求方法不支持", request);
    }

    @ExceptionHandler({NoHandlerFoundException.class, NoResourceFoundException.class})
    ResponseEntity<ApiResponse<Void>> unknownRoute(HttpServletRequest request) {
        return reply(HttpStatus.NOT_FOUND, 40400, "接口不存在", request);
    }

    // 日志只保留错误类型和请求编号，不记录可能包含私有参数的异常正文。
    @ExceptionHandler({DataAccessException.class, CannotCreateTransactionException.class})
    ResponseEntity<ApiResponse<Void>> database(Exception e, HttpServletRequest request) {
        log.warn("数据库暂不可用 requestId={} errorType={}", ApiResponse.requestId(request), e.getClass().getSimpleName());
        return expected(ApiProblem.unavailable(), request);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ApiResponse<Void>> unexpected(Exception e, HttpServletRequest request) {
        log.error("请求处理失败 requestId={} errorType={}", ApiResponse.requestId(request), e.getClass().getSimpleName());
        return reply(HttpStatus.INTERNAL_SERVER_ERROR, 50000, "操作失败，请稍后重试", request);
    }

    private ResponseEntity<ApiResponse<Void>> reply(HttpStatus status, int code, String message, HttpServletRequest request) {
        return ResponseEntity.status(status).header(HttpHeaders.CACHE_CONTROL, "no-store")
            .body(new ApiResponse<>(code, message, null, ApiResponse.requestId(request)));
    }
}
