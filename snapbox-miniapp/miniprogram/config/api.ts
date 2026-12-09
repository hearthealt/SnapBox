// 仅配置公开 API 域名，不放 AppSecret、数据库密码或测试账号。
// 例如 https://api.example.com：只填 HTTPS 源站，不加 /api/v1 或查询参数。
const HTTPS_ORIGINS: Record<WxEnvVersion, string> = {
  develop: '',
  trial: '',
  release: '',
};
const LOCAL_ORIGIN = 'http://127.0.0.1:8080';
const HTTPS_HOST = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/i;

export function apiOrigin(): string {
  const version = wx.getAccountInfoSync().miniProgram.envVersion;
  const origin = HTTPS_ORIGINS[version]?.trim().replace(/\/$/, '');
  if (origin) {
    if (!HTTPS_HOST.test(origin)) throw new Error('接口地址必须是合法的 HTTPS 域名');
    return origin;
  }
  const platform = wx.getDeviceInfo?.().platform || wx.getSystemInfoSync().platform;
  // 手机、体验版和正式版不回退到本机 HTTP，避免把 code 或会话发到错误环境。
  if (version === 'develop' && platform === 'devtools') return LOCAL_ORIGIN;
  throw new Error('尚未配置此版本的接口域名');
}
