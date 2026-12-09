import { isInstant, isServerId } from './fields';
import { objectOf, protocolError, request, uploadAvatar } from './http';
import { startNetworkTiming } from './timing';

export interface Profile {
  readonly id: string;
  readonly nickname: string;
  readonly zoneId: string;
  readonly avatarPath?: string;
}
export interface ProfileChange { nickname?: string; avatarFile?: string; zoneId?: string }
const PROFILE = '/api/v1/user/profile';
interface LoginReply { token: string; expiresAt: number; user: Profile; profileComplete?: boolean }

function readProfile(value: unknown): Profile {
  const { id, nickname, zoneId, avatarPath } = objectOf(value);
  if (!isServerId(id) || typeof nickname !== 'string' || typeof zoneId !== 'string') throw protocolError();
  if (avatarPath != null && avatarPath !== '/api/v1/user/profile/avatar') throw protocolError();
  return { id, nickname, zoneId, ...(avatarPath ? { avatarPath } : {}) };
}

export function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function loginReply(value: unknown): LoginReply {
  const { token, tokenType, expiresAt, user, profileComplete } = objectOf(value);
  if (tokenType !== 'Bearer' || !isSessionToken(token)
      || !isInstant(expiresAt) || Date.parse(expiresAt) <= Date.now()
      || (profileComplete !== undefined && typeof profileComplete !== 'boolean')) throw protocolError();
  return { token, expiresAt: Date.parse(expiresAt), user: readProfile(user), profileComplete };
}

export function wechatCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    const endTiming = startNetworkTiming('wx.login');
    const fail = () => {
      endTiming?.('network-error');
      reject(new Error('微信未能登录，请重试'));
    };
    try {
      wx.login({ timeout: 10_000, success: ({ code }) => {
        if (typeof code === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(code)) {
          endTiming?.('ok');
          resolve(code);
        } else fail();
      }, fail });
    } catch { fail(); }
  });
}

export async function loginFromWechat(origin: string): Promise<LoginReply> {
  // code 只使用一次，失败后只能由用户重新点击，重新调用 wx.login。
  const code = await wechatCode();
  return request(origin, '/api/v1/auth/wechat', { method: 'POST', body: { code } }, loginReply);
}

export function readAccount(origin: string, token: string, timeoutMs?: number): Promise<Profile> {
  return request(origin, PROFILE, { timeoutMs }, readProfile, token);
}

export function updateAccount(origin: string, token: string, change: ProfileChange): Promise<Profile> {
  if (change.avatarFile) {
    const fields: Record<string, string> = {};
    if (change.nickname !== undefined) fields.nickname = change.nickname;
    if (change.zoneId !== undefined) fields.zoneId = change.zoneId;
    return uploadAvatar(origin, PROFILE, token, change.avatarFile, fields, readProfile);
  }
  return request(origin, PROFILE, { method: 'POST', body: { nickname: change.nickname, zoneId: change.zoneId } }, readProfile, token);
}

export function revokeAccount(origin: string, token: string): Promise<void> {
  return request(origin, '/api/v1/auth/logout', { method: 'POST' }, (value) => {
    if (objectOf(value).loggedOut !== true) throw protocolError();
  }, token);
}

export function removeAccount(origin: string, token: string, code: string): Promise<void> {
  return request(origin, '/api/v1/user/deletion', { method: 'POST', body: { code }, timeoutMs: 25_000 }, (value) => {
    if (objectOf(value).deleted !== true) throw protocolError();
  }, token);
}
