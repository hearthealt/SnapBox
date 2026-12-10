package com.snapbox.admin.controller;

import com.snapbox.exception.ApiProblem;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** 只转发已知页面路由，不拦截原业务接口或缺失的静态文件。 */
@Controller
public class AdminShellController {
    @GetMapping({"/", "/login", "/users", "/records", "/storage", "/operations", "/settings", "/audit"})
    String page() {
        if (!new ClassPathResource("static/index.html").exists()) throw ApiProblem.notFound();
        return "forward:/index.html";
    }
}
