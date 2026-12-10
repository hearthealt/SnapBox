package com.snapbox.integration.wechat;

/** 将一次性微信凭证换成当前 AppID 下的最小身份，不向业务层传递 session_key。 */
public interface WechatCodeExchange {
    Identity exchange(String code);

    default Identity exchange(String code, com.snapbox.config.runtime.WechatCredentials credentials) {
        return exchange(code);
    }

    record Identity(String appId, String openid) {}
}
