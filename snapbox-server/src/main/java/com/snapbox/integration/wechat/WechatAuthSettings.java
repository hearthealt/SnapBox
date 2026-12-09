package com.snapbox.integration.wechat;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** 微信凭据只从服务端配置注入，不用于 API 响应或日志。 */
@ConfigurationProperties("snapbox.auth")
record WechatAuthSettings(String appId, String appSecret) {}
