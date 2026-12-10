package com.snapbox.integration.wechat;

/** 微信客户端单测使用的固定输入；实际服务按运行配置快照注入。 */
record WechatAuthSettings(String appId, String appSecret) {
    @Override public String toString() { return "WechatAuthSettings[redacted]"; }
}
