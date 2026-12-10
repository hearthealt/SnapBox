package com.snapbox.admin.security;

import com.snapbox.admin.controller.AdminShellController;
import com.snapbox.admin.service.AdminAccounts;
import com.snapbox.common.ApiResponse;
import com.snapbox.exception.ApiProblem;
import com.snapbox.security.SessionTokens;
import com.snapbox.admin.service.AdminSessions;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Clock;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.HttpStatus;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;
import org.springframework.web.util.ServletRequestPathUtils;
import org.springframework.web.util.UriUtils;

@Configuration(proxyBeanMethods=false)
public class AdminWebSecurity implements WebMvcConfigurer {
    public static final String PRINCIPAL="snapbox.admin.principal";
    private static final String CSRF="snapbox.admin.csrf";
    private static final String COOKIE="SNAPBOX_ADMIN_SESSION";
    private static final Set<String> READ=Set.of("GET","HEAD","OPTIONS");
    private static final String API="/admin-api/v1";
    private final AdminAccounts accounts;
    private final AdminSessions sessions;
    private final Clock clock;
    private final boolean cookieSecure;
    // 小规模私有后台的有界限流，不信任客户端提交的 X-Forwarded-For，不把键写进日志。
    private final Rate login=new Rate(10);
    private final Rate csrf=new Rate(90);
    private final Rate verification=new Rate(20);

    public AdminWebSecurity(AdminAccounts accounts,AdminSessions sessions,Clock clock,
            @Value("${SNAPBOX_ADMIN_COOKIE_SECURE:true}") boolean cookieSecure) {
        this.accounts=accounts; this.sessions=sessions; this.clock=clock; this.cookieSecure=cookieSecure;
    }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override public boolean preHandle(HttpServletRequest request,HttpServletResponse response,Object handler) {

                // 以 Spring 已匹配的控制器和路由模板为准，不用未经解析的 URI 判定权限。
                boolean api=handler instanceof HandlerMethod method
                    && method.getBeanType().getPackageName().equals(AdminShellController.class.getPackageName())
                    && !AdminShellController.class.isAssignableFrom(method.getBeanType());
                String path=String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
                boolean page=handler instanceof HandlerMethod method && AdminShellController.class.isAssignableFrom(method.getBeanType());
                String resource=handler instanceof ResourceHttpRequestHandler
                    ? UriUtils.decode(ServletRequestPathUtils.getCachedPathValue(request),StandardCharsets.UTF_8) : "";
                boolean assets=resource.matches("/(?:index\\.html|assets/.*)");
                if (!api && !page && !assets) return true;
                if (api && ApiResponse.requestId(request)==null) {
                    String id="req_"+UUID.randomUUID();
                    request.setAttribute(ApiResponse.REQUEST_ID,id);
                    response.setHeader("X-Request-Id",id);
                }
                response.setHeader("X-Content-Type-Options","nosniff");
                response.setHeader("X-Frame-Options","DENY");
                response.setHeader("Referrer-Policy","no-referrer");
                response.setHeader("Cache-Control","no-store");
                if (!accounts.enabled()) throw new ApiProblem(HttpStatus.NOT_FOUND,40420,"管理入口未启用");
                if (!api) {
                    if (resource.matches("/assets/[^/]+-[A-Za-z0-9_-]{8,}\\.[a-z0-9]+")) {
                        response.setHeader("Cache-Control","public, max-age=31536000, immutable");
                    }
                    response.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
                    return true;
                }
                String method=request.getMethod();
                if ("GET".equals(method) && (API+"/auth/csrf").equals(path)) {
                    csrf.allow(clock.millis());
                    return true;
                }
                String sessionToken=readCookie(request);
                var principal=sessions.active(sessionToken);
                if ("POST".equals(method) && (API+"/auth/login").equals(path)) {
                    tokenRequired(request,principal==null?anonymousCsrf(request):sessionCsrf(sessionToken));
                    login.allow(clock.millis());
                    return true;
                }
                // 先校验会话；已过期的写请求返回 401，不会被旧 CSRF 误判成 403。
                if (principal==null) throw ApiProblem.unauthorized();
                if (!READ.contains(method)) tokenRequired(request,sessionCsrf(sessionToken));
                request.setAttribute(PRINCIPAL,principal);
                if ("POST".equals(method) && path.startsWith(API+"/settings/")) verification.allow(clock.millis());
                return true;
            }
        });
    }

    public String token(HttpServletRequest request) {
        String token=readCookie(request);
        if (sessions.active(token)!=null) return sessionCsrf(token);
        // 匿名 Servlet 会话只用于登录前的五分钟 CSRF 检查，不保存登录态。
        var session=request.getSession(true);
        synchronized (session) {
            if (session.getAttribute(CSRF) instanceof String existing) return existing;
            session.setMaxInactiveInterval(300);
            String csrf=SessionTokens.randomToken();
            session.setAttribute(CSRF,csrf);
            return csrf;
        }
    }
    public String signIn(HttpServletRequest request,HttpServletResponse response,AdminAccounts.Principal principal) {
        var issued=sessions.issue(principal.id(),readCookie(request),ApiResponse.requestId(request));
        var anonymous=request.getSession(false);
        if (anonymous!=null) anonymous.invalidate();
        cookies(response,issued.token(),issued.lifetime());
        return sessionCsrf(issued.token());
    }
    public void signOut(HttpServletRequest request,HttpServletResponse response,AdminAccounts.Principal principal) {
        sessions.revoke(readCookie(request),principal.id(),ApiResponse.requestId(request));
        cookies(response,"",Duration.ZERO);
    }
    private static String readCookie(HttpServletRequest request) {
        var cookies=request.getCookies();
        if (cookies==null) return null;
        String token=null;
        for (var cookie:cookies) {
            if (!COOKIE.equals(cookie.getName())) continue;
            if (token!=null || !SessionTokens.valid(cookie.getValue())) return null;
            token=cookie.getValue();
        }
        return token;
    }
    private void cookies(HttpServletResponse response,String value,Duration lifetime) {
        response.addHeader(HttpHeaders.SET_COOKIE,ResponseCookie.from(COOKIE,value).path("/admin-api")
            .httpOnly(true).secure(cookieSecure).sameSite("Strict").maxAge(lifetime).build().toString());
    }
    private static String anonymousCsrf(HttpServletRequest request) {
        var session=request.getSession(false);
        return session!=null && session.getAttribute(CSRF) instanceof String csrf?csrf:null;
    }
    private static String sessionCsrf(String token) {
        // 与数据库摘要分域；同一登录会话重启后仍有相同 CSRF，换会话时随令牌轮换。
        return Base64.getUrlEncoder().withoutPadding().encodeToString(SessionTokens.digest("snapbox-admin-csrf-v1:"+token));
    }
    private static void tokenRequired(HttpServletRequest request,String expected) {
        String provided=request.getHeader("X-CSRF-Token");
        if (expected==null || provided==null || provided.length()!=expected.length()
                || !MessageDigest.isEqual(provided.getBytes(StandardCharsets.US_ASCII),expected.getBytes(StandardCharsets.US_ASCII))) {
            throw csrfError();
        }
    }
    private static ApiProblem csrfError() { return new ApiProblem(HttpStatus.FORBIDDEN,40322,"安全校验已失效，请刷新页面"); }

    private static final class Rate {
        private final int maximum;
        private long start;
        private int count;
        Rate(int maximum) { this.maximum=maximum; }
        synchronized void allow(long now) {
            if (start==0 || now-start>=60_000 || now<start) { start=now; count=0; }
            if (count>=maximum) throw new ApiProblem(HttpStatus.TOO_MANY_REQUESTS,42920,"操作过于频繁，请稍后再试");
            count++;
        }
    }
}
