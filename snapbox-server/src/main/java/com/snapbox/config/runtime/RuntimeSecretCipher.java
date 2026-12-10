package com.snapbox.config.runtime;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public final class RuntimeSecretCipher {
    static final String KEY_ID = "v1";
    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();
    private final String scope;

    public RuntimeSecretCipher(@Value("${SNAPBOX_RUNTIME_CONFIG_MASTER_KEY:}") String encoded,
            @Value("${SNAPBOX_RUNTIME_CONFIG_SCOPE:default}") String scope) {
        byte[] bytes;
        try { bytes = Base64.getDecoder().decode(encoded.trim()); }
        catch (IllegalArgumentException ignored) { bytes = new byte[0]; }
        key = bytes.length==32 ? new SecretKeySpec(bytes,"AES") : null;
        java.util.Arrays.fill(bytes,(byte)0);
        this.scope=scope;
    }
    public boolean ready() { return key!=null; }
    record Protected(byte[] nonce,byte[] sealed) {}

    Protected seal(WechatCredentials credential) throws GeneralSecurityException {
        byte[] nonce=new byte[12]; random.nextBytes(nonce);
        return new Protected(nonce,cipher(Cipher.ENCRYPT_MODE,nonce,credential.appId(),credential.version())
            .doFinal(credential.secret().getBytes(StandardCharsets.US_ASCII)));
    }
    WechatCredentials open(String appId,long version,String keyId,byte[] nonce,byte[] sealed) throws GeneralSecurityException {
        if (!KEY_ID.equals(keyId) || !WechatCredentials.validAppId(appId) || nonce==null || nonce.length!=12 || sealed==null) {
            throw new GeneralSecurityException("微信密钥密文无效");
        }
        byte[] bytes=cipher(Cipher.DECRYPT_MODE,nonce,appId,version).doFinal(sealed);
        try {
            var value=WechatCredentials.of(appId,new String(bytes,StandardCharsets.US_ASCII),version);
            if (value==null) throw new GeneralSecurityException("凭据格式不正确");
            return value;
        } finally { java.util.Arrays.fill(bytes,(byte)0); }
    }
    private Cipher cipher(int mode,byte[] nonce,String appId,long version) throws GeneralSecurityException {
        if (key==null) throw new GeneralSecurityException("配置主密钥不可用");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode,key,new GCMParameterSpec(128,nonce));
        cipher.updateAAD(("snapbox:wechat:"+scope+":"+appId+":"+version).getBytes(StandardCharsets.UTF_8));
        return cipher;
    }
}
