import { localApi } from './local-api';

// 仅配置公开 API 域名，不放 AppSecret、数据库密码或测试账号。
// 例如 https://api.example.com：只填 HTTPS 源站，不加 /api/v1 或查询参数。
const HTTPS_ORIGINS: Record<Exclude<WxEnvVersion, 'develop'>, string> = {
  trial: 'https://api.kunstone.com',
  release: 'https://api.kunstone.com',
};
const developerConfig: SnapBoxLocalApiConfig = localApi;
const LOCAL_ORIGIN = 'http://127.0.0.1:8080';
const HTTPS_HOST = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/i;
const LAN_HTTP_ORIGIN = /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):([1-9]\d{0,4})$/;

function isLanHttpOrigin(origin: string): boolean {
  const match = LAN_HTTP_ORIGIN.exec(origin);
  if (!match || Number(match[2]) > 65535) return false;
  const octets = match[1].split('.');
  if (!octets.every((part) => Number(part) <= 255 && String(Number(part)) === part)) return false;
  const [first, second] = octets.map(Number);
  // 仅接受私有 IPv4，拒绝公网、回环、域名及其它 URL 组成部分。
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

export function apiOrigin(): string {
  const version = wx.getAccountInfoSync().miniProgram.envVersion;
  const configuredOrigin = version === 'develop' ? developerConfig.httpsOrigin : HTTPS_ORIGINS[version];
  const origin = configuredOrigin?.trim().replace(/\/$/, '');
  if (origin) {
    if (!HTTPS_HOST.test(origin)) throw new Error('接口地址必须是合法的 HTTPS 域名');
    return origin;
  }
  // 体验版和正式版没有 HTTP 兜底；局域网地址只接受本机源码配置，不从扫码参数或缓存读取。
  if (version === 'develop') {
    const lan = developerConfig.lanOrigin.trim().replace(/\/$/, '');
    if (lan) {
      if (!isLanHttpOrigin(lan)) throw new Error('局域网调试地址必须是 HTTP 私有 IPv4 地址和端口');
      return lan;
    }
    const platform = wx.getDeviceInfo?.().platform || wx.getSystemInfoSync().platform;
    if (platform === 'devtools') return LOCAL_ORIGIN;
  }
  throw new Error('尚未配置此版本的接口域名');
}
