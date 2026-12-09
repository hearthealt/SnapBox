import type { Profile } from '../api/auth';
import { cachedMedia, rememberMedia } from './offline-cache';
import { downloadForSession, sessionView, subscribeSession } from './session';

type Priority = 'preview' | 'interactive';
interface Preview { local: string; until: number; avatar?: Profile }
interface Transfer {
  key: string; revision: number; path: string; avatar?: Profile; priority: Priority;
  promise: Promise<string>; resolve(local: string): void; reject(error: unknown): void;
}

const AVATAR = '/api/v1/user/profile/avatar';
const PREVIEW_TTL = 5 * 60_000, ORIGINAL_TTL = 45_000, PREVIEW_LIMIT = 64;
const previews = new Map<string, Preview>();
const transfers = new Map<string, Transfer>();
const waiting: Transfer[] = [];
let active = 0, cacheRevision = -1;

const sessionChanged = () => new Error('登录状态已变化');
function remove(job: Transfer): void {
  if (transfers.get(job.key) === job) transfers.delete(job.key);
}
subscribeSession(({ revision }) => {
  if (revision === cacheRevision) return;
  cacheRevision = revision;
  previews.clear();
  // 退出或换号后，尚未启动的旧附件请求不占用下载位。
  for (let i = waiting.length - 1; i >= 0; i--) {
    const job = waiting[i];
    if (job.revision !== revision) { waiting.splice(i, 1); remove(job); job.reject(sessionChanged()); }
  }
});

function canRead({ revision, avatar }: Transfer): boolean {
  const current = sessionView();
  return current.revision === revision && Boolean(current.profile) && (!avatar || current.profile === avatar);
}

function putPreview(key: string, entry: Preview): void {
  previews.delete(key);
  previews.set(key, entry);
  if (previews.size > PREVIEW_LIMIT) previews.delete(previews.keys().next().value!);
}

async function transfer(job: Transfer): Promise<void> {
  active++;
  try {
    const local = await downloadForSession(job.revision, job.path);
    if (!canRead(job)) throw sessionChanged();
    if (job.avatar || job.path.startsWith('/api/v1/attachments/')) {
      // 点开和长按短时间内复用同一份原图，缩略图不会替代原图。这里只记微信临时路径，不另存文件。
      const ttl = job.avatar || job.path.endsWith('?variant=thumb') ? PREVIEW_TTL : ORIGINAL_TTL;
      putPreview(job.key, { local, avatar: job.avatar, until: Date.now() + ttl });
    }
    if (!job.avatar) rememberMedia(job.revision, job.path, local);
    job.resolve(local);
  } catch (error) { job.reject(error); }
  finally { remove(job); active--; pump(); }
}

function pump(): void {
  while (waiting.length && active < 4) {
    const index = waiting.findIndex(job => job.priority === 'interactive');
    // 给主动点开的原图、语音或头像留一位，避免等整页缩略图下载完。
    if (index < 0 && active >= 3) return;
    const [job] = waiting.splice(Math.max(0, index), 1);
    if (canRead(job)) void transfer(job);
    else { remove(job); job.reject(sessionChanged()); }
  }
}

export function readMedia(revision: number, path: string, localOnly = false, priority: Priority = 'interactive'): Promise<string> {
  const current = sessionView();
  if (current.revision !== revision) return Promise.reject(sessionChanged());
  const local = path === AVATAR ? undefined : cachedMedia(path);
  if (local) return Promise.resolve(local);
  if (localOnly) return Promise.reject(new Error('未下载此附件，请联网查看'));
  if (!current.profile) return Promise.reject(new Error('请先登录'));

  const avatar = path === AVATAR ? current.profile : undefined;
  const key = revision + ':' + path;
  const preview = previews.get(key);
  if (preview) {
    previews.delete(key);
    if (preview.avatar === avatar && preview.until > Date.now()) {
      try {
        wx.getFileSystemManager().accessSync(preview.local);
        putPreview(key, preview);
        return Promise.resolve(preview.local);
      } catch { /* 微信清理过临时文件时重新下载。 */ }
    }
  }
  const existing = transfers.get(key);
  if (existing && existing.avatar === avatar) {
    if (priority === 'interactive') { existing.priority = priority; pump(); }
    return existing.promise;
  }
  let resolve!: Transfer['resolve'], reject!: Transfer['reject'];
  const promise = new Promise<string>((done, fail) => { resolve = done; reject = fail; });
  const job = { key, revision, path, avatar, priority, promise, resolve, reject };
  transfers.set(key, job);
  waiting.push(job);
  pump();
  return promise;
}
