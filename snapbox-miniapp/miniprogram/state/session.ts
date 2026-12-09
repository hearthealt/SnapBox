import { loginFromWechat, readAccount, removeAccount, revokeAccount, updateAccount, wechatCode } from '../api/auth';
import type { Profile, ProfileChange } from '../api/auth';
import { ApiError, downloadFile, protocolError, request, uploadFile } from '../api/http';
import type { RequestOptions } from '../api/http';
import { clearCredential, currentSessionScope, readCredential, saveCredential } from './session-cache';
import type { SessionCredential } from './session-cache';

interface Session extends SessionCredential { profile: Profile }
export type RecoveryState = 'idle' | 'checking' | 'retry';
type SignInMode = 'standard' | 'saved-profile';
export interface SessionView {
  readonly profile: Profile | null;
  readonly revision: number;
  readonly recovery: RecoveryState;
}

const RESTORE_TIMEOUT_MS = 5_000;
let session: Session | null = null;
let revision = 0;
let recovery: RecoveryState = 'idle';
let restoreTask: Promise<Profile | null> | undefined;
let signInTask: { mode: SignInMode; promise: Promise<Profile> } | undefined;
let signOutTask: Promise<boolean> | undefined;
const observers = new Set<(view: SessionView) => void>();

function snapshot(): SessionView { return { profile: session?.profile || null, revision, recovery }; }
function publish(): void {
  const view = snapshot();
  for (const listener of observers) listener(view);
}
function setRecovery(next: RecoveryState): void {
  if (recovery === next) return;
  recovery = next;
  publish();
}
function replace(next: Session | null): void {
  session = next;
  recovery = 'idle';
  revision++;
  publish();
}
function forgetSession(): void {
  clearCredential();
  replace(null);
}
function active(): Session | null {
  if (session && session.expiresAt <= Date.now()) forgetSession();
  return session;
}
export function sessionView(): SessionView { active(); return snapshot(); }

export function subscribeSession(listener: (view: SessionView) => void): () => void {
  observers.add(listener);
  return () => { observers.delete(listener); };
}

function cachedCredential(): SessionCredential | null {
  // 未配置接口域名时，不读取缓存去猜测源站。
  try { return readCredential(currentSessionScope()); }
  catch { return null; }
}

export type OfflineScope = Pick<SessionCredential,'appId'|'envVersion'|'origin'|'userId'>;

/** 曾验证过的会话允许保存本机草稿；真正同步仍须服务端恢复会话。 */
export function offlineScope(): OfflineScope | null {
  const current = active() || cachedCredential();
  if (!current) return null;
  const { appId, envVersion, origin, userId } = current;
  return { appId, envVersion, origin, userId };
}

export function restoreSession(): Promise<Profile | null> {
  const current = active();
  if (current || signInTask || signOutTask) return Promise.resolve(current?.profile ?? null);
  if (restoreTask) return restoreTask;
  const cached = cachedCredential();
  if (!cached) {
    setRecovery('idle');
    return Promise.resolve(null);
  }
  const before = revision;
  const task = (async () => {
    let profile: Profile;
    try {
      // 只用原凭证读取服务端资料；不自动调用 wx.login，不重放资料修改或保存请求。
      profile = await readAccount(cached.origin, cached.token, RESTORE_TIMEOUT_MS);
    } catch (error) {
      if (revision === before) {
        const invalid = cached.expiresAt <= Date.now() || error instanceof ApiError && error.status === 401;
        if (invalid) clearCredential();
        setRecovery(invalid ? 'idle' : 'retry');
      }
      return null;
    }
    if (revision !== before) return null;
    if (profile.id !== cached.userId || cached.expiresAt <= Date.now()) {
      clearCredential();
      setRecovery('idle');
      return null;
    }
    replace({ ...cached, profile });
    return profile;
  })().finally(() => { if (restoreTask === task) restoreTask = undefined; });
  restoreTask = task;
  setRecovery('checking');
  return task;
}

export function signIn(mode: SignInMode = 'standard'): Promise<Profile> {
  const current = active();
  if (current) return Promise.resolve(current.profile);
  if (signInTask) {
    if (signInTask.mode === mode) return signInTask.promise;
    return Promise.reject(new ApiError('session', '正在登录，请稍后再试'));
  }
  if (signOutTask) return Promise.reject(new ApiError('session', '正在退出，请稍后再试'));
  if (recovery === 'checking') return Promise.reject(new ApiError('session', '正在恢复登录，请稍后再试'));
  // 恢复失败时允许用户主动登录；新登录验证成功以前仍保留旧凭证供重试。
  const before = revision;
  // 合并登录按钮的重复点击，同一个微信 code 不会被交换两次。
  const task = (async () => {
    const scope = currentSessionScope();
    const issued = await loginFromWechat(scope.origin);
    let profile: Profile;
    try {
      profile = await readAccount(scope.origin, issued.token);
      if (revision !== before) throw new ApiError('session', '登录状态已变化');
      if (profile.id !== issued.user.id || issued.expiresAt <= Date.now()) throw protocolError();
      // 只有服务端确认当前微信账号的资料已保存，才能走已有账号入口。
      if (mode === 'saved-profile' && (!profile.avatarPath || !profile.nickname.trim())) {
        throw new ApiError('session', '还未设置头像或昵称，请先完善资料，再点「首次登录」');
      }
    } catch (error) {
      // 未通过确认的令牌不进入本机会话；仅尝试撤销本次签发的令牌。
      void revokeAccount(scope.origin, issued.token).catch(() => { /* 未能撤销时由服务端到期清理。 */ });
      throw error;
    }
    const credential = { ...scope, token: issued.token, expiresAt: issued.expiresAt, userId: profile.id };
    saveCredential(credential);
    replace({ ...credential, profile });
    return profile;
  })().finally(() => { if (signInTask?.promise === task) signInTask = undefined; });
  signInTask = { mode, promise: task };
  return task;
}

/** true 表示服务端确认退出或会话原本无效；网络失败也立即清除本机登录。 */
export function signOut(): Promise<boolean> {
  if (signOutTask) return signOutTask;
  const current = active() || cachedCredential();
  if (current) {
    signOutTask = revokeAccount(current.origin, current.token)
      .then(() => true, (error: unknown) => error instanceof ApiError && error.status === 401)
      .finally(() => { signOutTask = undefined; });
  }
  // 晚到的恢复或登录结果不得重新建立已退出的会话。
  restoreTask = undefined;
  signInTask = undefined;
  forgetSession();
  return signOutTask ?? Promise.resolve(true);
}

export function requestForSession<T>(expectedRevision: number, path: string, options: RequestOptions,
    decode: (body: unknown) => T): Promise<T> {
  return withSession(expectedRevision, (current) => request(current.origin, path, options, decode, current.token));
}

export function uploadForSession<T>(revision: number, filePath: string, fields: Record<string,string>, decode: (data: unknown)=>T): Promise<T> {
  return withSession(revision, (current) => uploadFile(current.origin,'/api/v1/attachments/upload',current.token,filePath,'file',fields,decode));
}

export function restoreBackupForSession<T>(revision: number, filePath: string, decode: (data: unknown) => T): Promise<T> {
  return withSession(revision, current => uploadFile(current.origin,'/api/v1/backup/restore',current.token,filePath,'file',{},decode));
}

export function downloadForSession(revision: number,path: string): Promise<string> {
  return withSession(revision,(current)=>downloadFile(current.origin,path,current.token));
}

export async function saveOwnProfile(expectedRevision: number, change: ProfileChange): Promise<Profile> {
  const profile = await withSession(expectedRevision, (current) => updateAccount(current.origin, current.token, change));
  const current = active();
  if (!current || revision !== expectedRevision) throw new ApiError('session', '登录状态已变化');
  if (profile.id !== current.profile.id) throw protocolError();
  // 改资料不切换账号，不清空当前记录草稿；晚到的旧会话响应不能覆盖新账号。
  current.profile = profile;
  publish();
  return profile;
}

/** 只有后端确认注销后，才按注销流程清除本机凭证。 */
export async function deleteOwnAccount(expectedRevision: number): Promise<void> {
  const current = active();
  if (!current || revision !== expectedRevision) throw new ApiError('session', '请先登录');
  // 微信身份核验不走登录流程；若期间切换账号，不再发出注销请求。
  const proof = await wechatCode();
  if (active() !== current) throw new ApiError('session', '登录状态已变化');
  try { await removeAccount(current.origin, current.token, proof); }
  catch (error) {
    if (session === current && error instanceof ApiError && error.status === 401) forgetSession();
    throw error;
  }
  // 并行请求可能先收到 401。仍把确认结果交给页面清理旧账号队列，不影响后来登录的账号。
  if (session === current) forgetSession();
}

async function withSession<T>(expectedRevision: number, action: (current: Session) => Promise<T>): Promise<T> {
  const current = active();
  if (!current || expectedRevision !== revision) throw new ApiError('session', '请先登录');
  try {
    const result = await action(current);
    if (active() !== current) throw new ApiError('session', '登录状态已变化');
    return result;
  } catch (error) {
    // 旧请求的 401 不能退出新会话，旧响应也不能出现在新账号页面。
    if (session !== current) throw new ApiError('session', '登录状态已变化');
    if (error instanceof ApiError && error.status === 401) forgetSession();
    throw error;
  }
}
