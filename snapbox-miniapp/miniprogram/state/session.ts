import { loginFromWechat, readAccount, removeAccount, revokeAccount, updateAccount, wechatCode } from '../api/auth';
import type { Profile, ProfileChange } from '../api/auth';
import { ApiError, downloadFile, protocolError, request, uploadFile } from '../api/http';
import type { RequestOptions } from '../api/http';
import { localAvatar, nicknameError } from '../model/profile';
import { clearCredential, currentSessionScope, readCredential, saveCredential } from './session-cache';
import type { SessionCredential } from './session-cache';

interface Session extends SessionCredential { profile: Profile }
export type RecoveryState = 'idle' | 'checking' | 'retry';
interface VerifiedLogin { revision: number; account: Session }
export interface ProfileSetup { needsAvatar: boolean; suggestedNickname: string }
interface ProfileLogin { owner: object; verified?: VerifiedLogin; saving?: boolean }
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
let signInTask: Promise<Profile> | undefined;
let profileLogin: ProfileLogin | undefined;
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
  if (current || signInTask || profileLogin || signOutTask) return Promise.resolve(current?.profile ?? null);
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

function discardLogin(account: Session): void {
  void revokeAccount(account.origin, account.token).catch(() => { /* 无法撤销时由服务端到期清理。 */ });
}

async function verifyLogin(): Promise<VerifiedLogin> {
  const before = revision, scope = currentSessionScope();
  const issued = await loginFromWechat(scope.origin);
  const credential = { ...scope, token: issued.token, expiresAt: issued.expiresAt, userId: issued.user.id };
  try {
    // 新服务登录即返回完整的资料快照；旧版未更新时仍查资料，不能把老用户误判为首次登录。
    const profile = issued.profileComplete === undefined ? await readAccount(scope.origin, issued.token) : issued.user;
    if (profile.id !== credential.userId) throw protocolError();
    const verified = { revision: before, account: { ...credential, profile } };
    assertLoginCurrent(verified);
    return verified;
  } catch (error) {
    discardLogin({ ...credential, profile: issued.user });
    throw error;
  }
}

function assertLoginCurrent({ revision: before, account }: VerifiedLogin): void {
  if (revision !== before || account.expiresAt <= Date.now()) throw new ApiError('session', '登录状态已变化，请重试');
  const scope = currentSessionScope();
  if (scope.appId !== account.appId || scope.envVersion !== account.envVersion || scope.origin !== account.origin) {
    throw new ApiError('session', '登录环境已变化，请重试');
  }
}

function activateLogin(verified: VerifiedLogin): Profile {
  assertLoginCurrent(verified);
  const { profile, ...credential } = verified.account;
  saveCredential(credential);
  replace(verified.account);
  return profile;
}

function guardSignIn(): void {
  if (signOutTask) throw new ApiError('session', '正在退出，请稍后再试');
  if (recovery === 'checking') throw new ApiError('session', '正在恢复登录，请稍后再试');
  if (signInTask) throw new ApiError('session', '正在登录，请稍后再试');
}

export function signIn(): Promise<Profile> {
  const current = active();
  if (current) return Promise.resolve(current.profile);
  if (signInTask) return signInTask;
  if (profileLogin) return Promise.reject(new ApiError('session', '正在登录，请稍后再试'));
  const task = (async () => {
    guardSignIn();
    const verified = await verifyLogin();
    try { return activateLogin(verified); }
    catch (error) { discardLogin(verified.account); throw error; }
  })().finally(() => { if (signInTask === task) signInTask = undefined; });
  signInTask = task;
  return task;
}

function suggestedNickname(profile: Profile): string {
  const nickname = profile.nickname.trim();
  // 服务端建号时的占位名不当作用户填过的昵称；编号保留字符串精度。
  return nickname && nickname !== '收纳用户' ? nickname : '收纳用户_' + profile.id;
}

function cancelLogin(flow: ProfileLogin): void {
  if (profileLogin !== flow) return;
  profileLogin = undefined;
  if (flow.verified) discardLogin(flow.verified.account);
}

export function cancelProfileLogin(owner: object): void {
  if (profileLogin?.owner === owner) cancelLogin(profileLogin);
}

export function hasProfileLogin(owner: object): boolean { return profileLogin?.owner === owner; }

/** 资料缺失时仅暂存已验证的令牌，不让其他页面进入登录态，也不写本机凭证。 */
export async function beginProfileLogin(owner: object): Promise<ProfileSetup | null> {
  if (active()) return null;
  guardSignIn();
  // 换到其他 Tab 点击登录时，不打断已发出的首次资料保存。
  if (profileLogin?.saving) throw new ApiError('session', '正在保存资料，请稍后再试');
  if (profileLogin) cancelLogin(profileLogin);
  const flow: ProfileLogin = { owner };
  profileLogin = flow;
  try {
    const verified = await verifyLogin();
    if (profileLogin !== flow) {
      discardLogin(verified.account);
      throw new ApiError('session', '本次登录已取消');
    }
    flow.verified = verified;
    const profile = verified.account.profile;
    if (profile.avatarPath && profile.nickname.trim()) {
      activateLogin(verified);
      if (profileLogin === flow) profileLogin = undefined;
      return null;
    }
    return { needsAvatar: !profile.avatarPath, suggestedNickname: suggestedNickname(profile) };
  } catch (error) {
    cancelLogin(flow);
    throw error;
  }
}

export async function finishProfileLogin(owner: object, avatarFile: string, nickname: string): Promise<void> {
  const flow = profileLogin, verified = flow?.verified;
  if (!flow || flow.owner !== owner || !verified || flow.saving) throw new ApiError('session', '请重新开始微信登录');
  const account = verified.account;
  try { assertLoginCurrent(verified); }
  catch (error) { cancelLogin(flow); throw error; }
  const avatar = localAvatar(avatarFile);
  if (!account.profile.avatarPath && !avatar) throw new Error('请先选择头像');
  const name = nickname.trim() || suggestedNickname(account.profile);
  const error = nicknameError(name);
  if (error) throw new Error(error);
  flow.saving = true;
  try {
    const profile = await updateAccount(account.origin, account.token, { avatarFile: avatar, nickname: name });
    if (profileLogin !== flow) throw new ApiError('session', '本次登录已取消');
    if (profile.id !== account.userId || !profile.avatarPath || !profile.nickname.trim()) throw protocolError();
    try { activateLogin({ ...verified, account: { ...account, profile } }); }
    catch (error) { cancelLogin(flow); throw error; }
    if (profileLogin === flow) profileLogin = undefined;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) cancelLogin(flow);
    throw error;
  } finally { flow.saving = false; }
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
  if (profileLogin) cancelLogin(profileLogin);
  forgetSession();
  return signOutTask ?? Promise.resolve(true);
}

export function requestForSession<T>(expectedRevision: number, path: string, options: RequestOptions,
    decode: (body: unknown) => T): Promise<T> {
  return withSession(expectedRevision, (current) => request(current.origin, path, options, decode, current.token));
}

export function uploadForSession<T>(revision: number, filePath: string, fields: Record<string,string>, decode: (data: unknown)=>T,
    onProgress?: (progress:number)=>void): Promise<T> {
  return withSession(revision, (current) => uploadFile(current.origin,'/api/v1/attachments/upload',current.token,filePath,'file',fields,decode,onProgress));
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
