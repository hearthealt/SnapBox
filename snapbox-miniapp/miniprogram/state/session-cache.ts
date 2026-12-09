import { isServerId } from '../api/fields';
import { isSessionToken } from '../api/auth';
import { apiOrigin } from '../config/api';

const STORAGE_KEY = 'snapbox.auth.session.v1';
interface Scope { readonly origin: string; readonly appId: string; readonly envVersion: WxEnvVersion }
export interface SessionCredential extends Scope {
  readonly token: string;
  readonly expiresAt: number;
  readonly userId: string;
}

export function currentSessionScope(): Scope {
  const { appId, envVersion } = wx.getAccountInfoSync().miniProgram;
  return { appId, envVersion, origin: apiOrigin() };
}

// 微信私有缓存仅保留当前 AppID、版本、API 源站下的短期登录凭证，不缓存资料或收纳记录。
export function readCredential(scope: Scope): SessionCredential | null {
  let raw: unknown;
  try { raw = wx.getStorageSync(STORAGE_KEY); }
  catch { return null; }
  if (raw == null || raw === '') return null;
  if (typeof raw === 'object') {
    const value = raw as Partial<SessionCredential>;
    const { appId, envVersion, origin, token, expiresAt, userId } = value;
    if (appId === scope.appId && envVersion === scope.envVersion && origin === scope.origin
        && isSessionToken(token) && typeof expiresAt === 'number' && Number.isSafeInteger(expiresAt)
        && expiresAt > Date.now() && isServerId(userId)) {
      return { ...scope, token, expiresAt, userId };
    }
  }
  clearCredential();
  return null;
}

export function saveCredential(credential: SessionCredential): void {
  try { wx.setStorageSync(STORAGE_KEY, credential); }
  catch { /* 若设备存储不可用，本次登录仍可正常使用。 */ }
}

export function clearCredential(): void {
  try { wx.removeStorageSync(STORAGE_KEY); }
  catch { /* 存储异常不阻塞内存清理和服务端撤销。 */ }
}
