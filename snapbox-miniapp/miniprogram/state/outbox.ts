import { isServerId } from '../api/fields';
import { ApiError, objectOf, protocolError } from '../api/http';
import { createText, editRecord, trashRecord } from '../api/records';
import type { RecordSummary, TextDraft } from '../api/records';
import { newWriteKey } from '../platform/write-key';
import type { DraftFile } from './media-draft';
import { forgetDetail, rememberDetail } from './offline-cache';
import { offlineScope, restoreSession, sessionView, subscribeSession, uploadForSession } from './session';
import type { OfflineScope } from './session';
import { normalizeDraft, SAFE_REPLAY_MS } from './text-save';
import type { FrozenCreate } from './text-save';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_JOBS = 30;
const MAX_BYTES = 30 * 1024 * 1024;

interface SavedFile { key: string; kind: 'image'|'voice'; durationMs: number; bytes: number; ext: 'jpg'|'png'|'mp3' }
type RecordChange = { kind: 'edit'; id: string; version: number; order: (string|number)[] }
  | { kind: 'trash'; id: string; version: number };
interface Job { key: string; scope: OfflineScope; createdAt: number; draft: TextDraft; files: SavedFile[]; frozen?: FrozenCreate; change?: RecordChange }
type Stop = 'uncertain'|'rejected'|'missing'|'conflict';
export interface PendingItem { key: string; title: string; content: string; note: string; files: DraftFile[]; problem: string;
  recordId?: string; action?: 'edit'|'trash' }
const labels: Record<Stop,string> = {
  uncertain: '请先核对收纳，避免重复保存', rejected: '同步未完成，请核对内容或附件', missing: '本机文件不可用',
  conflict: '云端记录已变化，未覆盖。请核对原记录后处理本机修改。',
};
let online: boolean | undefined;
let networkRevision = 0;
let initialized = false;
let flight: Promise<number> | undefined;
let foreground = false;
let wake: TimerId | undefined;
const listeners = new Set<(synced: boolean) => void>();

function same(a: OfflineScope | null, b: OfflineScope): boolean {
  return !!a && a.appId === b.appId && a.envVersion === b.envVersion && a.origin === b.origin && a.userId === b.userId;
}
function directory(scope: OfflineScope): string {
  // 源站编码为纯文件名字符；不使用扫码参数或服务器提供的任意路径。
  const origin = Array.from(scope.origin).map((c) => c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  const appId = Array.from(scope.appId).map((c) => c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  return `${wx.env.USER_DATA_PATH}/snapbox-outbox-v1/${appId}/${scope.envVersion}/${origin}/${scope.userId}`;
}
function filePath(dir: string, job: Job, i: number): string { return `${dir}/${job.key}.${i}.${job.files[i].ext}`; }
function exists(fs: WxFileSystem, path: string): boolean {
  try { fs.accessSync(path); return true; } catch { return false; }
}
function drop(fs: WxFileSystem, path: string): void { try { fs.unlinkSync(path); } catch { /* 可能尚未创建或已清理。 */ } }
function writeOnce(fs: WxFileSystem, path: string, entry: unknown): void {
  if (exists(fs,path)) throw new Error('本机提交已存在');
  const staging = path + '.tmp';
  try { fs.writeFileSync(staging,JSON.stringify(entry),'utf8'); fs.renameSync(staging,path); }
  finally { drop(fs,staging); }
}
function read<T>(fs: WxFileSystem, path: string): T { return JSON.parse(fs.readFileSync(path,'utf8')) as T; }
function load(dir: string, scope: OfflineScope, fs: WxFileSystem): Job[] {
  if (!exists(fs,dir)) return [];
  const result: Job[] = [];
  for (const name of fs.readdirSync(dir)) {
    const key = name.slice(0,-5);
    if (!name.endsWith('.json') || !UUID.test(key)) continue;
    try {
      const job = read<Job>(fs,`${dir}/${name}`);
      if (job.key !== key || !same(job.scope,scope) || !Number.isFinite(job.createdAt)
          || !Array.isArray(job.files) || job.files.length > 10
          || !job.files.every((f) => UUID.test(f.key) && ((f.kind === 'image' && ['png','jpg'].includes(f.ext) && f.durationMs === 0)
            || (f.kind === 'voice' && f.ext === 'mp3' && Number.isInteger(f.durationMs) && f.durationMs >= 300 && f.durationMs <= 60_000))
            && Number.isSafeInteger(f.bytes) && f.bytes > 0 && f.bytes <= 10 * 1024 * 1024)) continue;
      if (job.change !== undefined && !validChange(job.change,job.files.length)) continue;
      if (job.change?.kind==='edit') checkedEdit(job.draft,job.change.order.length);
      else if (job.change?.kind!=='trash') normalizeDraft(job.draft,job.files.length > 0);
      if (job.change?.kind==='trash' && (typeof job.draft.title!=='string' || job.draft.content!=='')) continue;
      result.push(job);
    } catch { /* 损坏的文件绝不当作一个可重新发送的新记录。 */ }
  }
  return result.sort((a,b)=>a.createdAt-b.createdAt);
}
function validChange(change: RecordChange, fileCount: number): boolean {
  if (!change || !isServerId(change.id) || !Number.isSafeInteger(change.version) || change.version<1) return false;
  if (change.kind==='trash') return fileCount===0;
  if (change.kind!=='edit' || !Array.isArray(change.order) || change.order.length>10) return false;
  const local=change.order.filter(id=>typeof id==='number');
  return new Set(change.order).size===change.order.length && local.length===fileCount
    && local.every(index=>Number.isInteger(index) && index>=0 && index<fileCount)
    && change.order.every(id=>typeof id==='number' || isServerId(id));
}

function checkedEdit(draft: TextDraft, fileCount: number): TextDraft {
  const body=normalizeDraft(draft,fileCount>0);
  if (draft.tagIds && (draft.tagIds.length>12 || !draft.tagIds.every(isServerId))) throw new Error('标签无效');
  return {...body, tagIds:[...draft.tagIds??[]],
    ...(draft.recognitionOverride!==undefined ? { recognitionOverride:draft.recognitionOverride } : {})};
}

function frozen(fs: WxFileSystem, dir: string, job: Job): FrozenCreate | undefined {
  const marker = `${dir}/${job.key}.send.json`;
  if (job.frozen === undefined && !exists(fs,marker)) return undefined;
  const value = job.frozen === undefined ? read<FrozenCreate>(fs,marker) : job.frozen;
  if (!value || typeof value!=='object' || !value.body || typeof value.body!=='object') throw new Error('无法确认保存回执');
  return value;
}
function validWindow(value: FrozenCreate, job: Job): boolean {
  return value.key === job.key && Number.isFinite(value.startedAt)
    && Date.now() >= value.startedAt && (job.change?.kind==='edit' || Date.now() - value.startedAt < SAFE_REPLAY_MS)
    && replayMatches(value,job);
}
function replayMatches(value: FrozenCreate, job: Job): boolean {
  const {attachmentIds = [], ...body} = value.body;
  const change=job.change;
  if (change?.kind==='edit') return Array.isArray(attachmentIds) && attachmentIds.length===change.order.length
    && new Set(attachmentIds).size===attachmentIds.length && attachmentIds.every(isServerId)
    && change.order.every((ref,i)=>typeof ref==='number' || ref===attachmentIds[i]) && JSON.stringify(body)===JSON.stringify(job.draft);
  return Array.isArray(attachmentIds) && attachmentIds.length===job.files.length && attachmentIds.every(isServerId)
    && new Set(attachmentIds).size===attachmentIds.length && JSON.stringify(body)===JSON.stringify(job.draft);
}
function problem(fs: WxFileSystem, dir: string, job: Job): Stop | undefined {
  try {
    const fixed = frozen(fs,dir,job);
    if (fixed && !validWindow(fixed,job)) return 'uncertain';
    const stopped = `${dir}/${job.key}.stop.json`;
    if (exists(fs,stopped)) {
      const reason = read<Stop>(fs,stopped);
      return reason === 'uncertain' || reason === 'missing' || reason === 'conflict' ? reason : 'rejected';
    }
    if (!fixed && job.files.some((_,i)=>!exists(fs,filePath(dir,job,i)))) return 'missing';
  } catch { return 'uncertain'; }
  return undefined;
}
function publish(synced = false): void { for (const listener of listeners) listener(synced); }
export function observeOutbox(listener: (synced: boolean) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function isKnownOffline(): boolean { return online === false; }
export function outboxBusy(): boolean { return flight !== undefined; }
export function pendingItems(): PendingItem[] {
  const scope = offlineScope(); if (!scope) return [];
  try {
    const fs = wx.getFileSystemManager(), dir = directory(scope);
    return load(dir,scope,fs).map((job)=>{
      const reason = problem(fs,dir,job);
      return {key:job.key,title:job.draft.title || Array.from(job.draft.content.trim()).slice(0,60).join('') || (job.files[0]?.kind==='voice'?'语音':'图片'),
        content:job.draft.content,note:job.draft.note || '',problem:reason ? labels[reason] : '',
        ...(job.change ? {recordId:job.change.id,action:job.change.kind} : {}),
        files:job.files.flatMap((f,i)=>{
          const local=filePath(dir,job,i);
          return exists(fs,local)?[{id:f.key,kind:f.kind,local,durationMs:f.durationMs}]:[];
        })};
    });
  } catch { return []; }
}

export async function queueOffline(scope: OfflineScope, draft: TextDraft, files: DraftFile[], existing?: FrozenCreate): Promise<void> {
  const body = normalizeDraft(draft,files.length > 0);
  if (body.attachmentIds?.length || files.length > 10 || files.some((file)=>!file.local || file.serverId
      || (file.kind==='voice' ? !Number.isInteger(file.durationMs) || file.durationMs<300 || file.durationMs>60_000 : file.kind!=='image' || file.durationMs!==0))) throw new Error('仅能离线保存本机新记录');
  await persist(scope,body,files,existing);
}

export function pendingChange(id: string): PendingItem | undefined {
  return pendingItems().find(job=>job.recordId===id);
}
export function queueRecordEdit(scope: OfflineScope, item: Pick<RecordSummary,'id'|'version'>, draft: TextDraft, files: DraftFile[]): Promise<void> {
  const local: DraftFile[]=[];
  const order=files.map(file=>file.serverId ?? (local.push(file)-1));
  if (local.some(file=>!file.local || (file.kind==='voice' && (!Number.isInteger(file.durationMs) || file.durationMs<300 || file.durationMs>60_000)))) {
    throw new Error('本机附件不可用，请重新添加');
  }
  const change: RecordChange={kind:'edit',id:item.id,version:item.version,order};
  if (!validChange(change,local.length)) throw new Error('记录或附件编号无效');
  return persist(scope,checkedEdit(draft,files.length),local,undefined,change);
}
export function queueRecordTrash(scope: OfflineScope, item: RecordSummary): Promise<void> {
  const change: RecordChange={kind:'trash',id:item.id,version:item.version};
  if (!validChange(change,0)) throw new Error('记录编号无效');
  return persist(scope,{title:item.title,content:'',sourceType:0},[],undefined,change);
}

async function persist(scope: OfflineScope, body: TextDraft, files: DraftFile[], existing?: FrozenCreate, change?: RecordChange): Promise<void> {
  const revision=sessionView().revision;
  const current=()=>same(offlineScope(),scope) && sessionView().revision===revision;
  const key = existing?.key || await newWriteKey();
  if (!UUID.test(key) || !current()) throw new Error('登录状态已变化');
  const fs = wx.getFileSystemManager(), dir = directory(scope);
  if (exists(fs,`${dir}/${key}.json`)) return;

  const media = await Promise.all(files.map(async (file): Promise<SavedFile> => {
    const bytes = fs.statSync(file.local).size;
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > (file.kind === 'image' ? 10 : 2) * 1024 * 1024) throw new Error('文件超过离线保存大小限制');
    return {key:await newWriteKey(),kind:file.kind,durationMs:file.durationMs,bytes,
      ext:file.kind === 'voice' ? 'mp3' : /\.png(?:$|[?#])/i.test(file.local) ? 'png' : 'jpg'};
  }));
  if (!current()) throw new Error('登录状态已变化');
  if (exists(fs,`${dir}/${key}.json`)) return;
  const latest = load(dir,scope,fs);
  if (change && latest.some(job=>job.change?.id===change.id)) throw new Error('这条记录已有待同步操作，请先到收纳处理');
  const used = latest.reduce((total,row)=>total+row.files.reduce((sum,f)=>sum+f.bytes,0),0);
  if (latest.length >= MAX_JOBS || used + media.reduce((sum,f)=>sum+f.bytes,0) > MAX_BYTES) throw new Error('待同步空间已满，请联网同步后再试');
  const job: Job = {key,scope,createdAt:Date.now(),draft:body,files:media,frozen:existing,change};
  const copied: string[] = [];
  try {
    if (!exists(fs,dir)) fs.mkdirSync(dir,true);
    else pruneOrphans(fs,dir);
    files.forEach((file,i)=> { const target = filePath(dir,job,i); copied.push(target); fs.copyFileSync(file.local,target); });
    writeOnce(fs,`${dir}/${key}.json`,job);
  } catch {
    copied.forEach((path)=>drop(fs,path));
    throw new Error('本机保存失败，请检查文件或可用空间后重试');
  }
  publish();
  retryLater();
}

// 上次中途退出可能只留下附件或临时清单；已有主清单的文件一律不动。
function pruneOrphans(fs: WxFileSystem, dir: string): void {
  const names = new Set(fs.readdirSync(dir));
  for (const name of names) {
    const key = name.slice(0,36), suffix = name.slice(36);
    if (!UUID.test(key) || names.has(`${key}.json`)) continue;
    if (/^\.[0-9]\.(?:png|jpg|mp3)$|^\.(?:send\.json|stop\.json|json\.tmp)(?:\.tmp)?$/.test(suffix)) drop(fs,`${dir}/${name}`);
  }
}

function remove(fs: WxFileSystem, dir: string, job: Job): void {
  // 先移除清单，再清理附件与回执副本。删除清单失败时仍能用原幂等键恢复。
  fs.unlinkSync(`${dir}/${job.key}.json`);
  job.files.forEach((_,i)=>drop(fs,filePath(dir,job,i)));
  drop(fs,`${dir}/${job.key}.send.json`);
  drop(fs,`${dir}/${job.key}.stop.json`);
}
/** 注销成功后只清本设备的对应账号目录，不清其他账号或环境的待同步文件。 */
export function clearAccountOutbox(scope: OfflineScope): boolean {
  try {
    if (!isServerId(scope.userId)) return false;
    const fs = wx.getFileSystemManager(), dir = directory(scope);
    if (!exists(fs,dir)) return true;
    let clean = true;
    for (const name of fs.readdirSync(dir)) {
      if (!UUID.test(name.slice(0,36)) || !/^\.[a-z0-9.]+$/.test(name.slice(36))) continue;
      const path = `${dir}/${name}`;
      try { fs.unlinkSync(path); } catch { if (exists(fs,path)) clean = false; }
    }
    publish();
    return clean;
  } catch { return false; }
}

export function discardPending(key: string): void {
  const scope = offlineScope();
  if (!scope || flight || !UUID.test(key)) throw new Error('请等同步结束后再操作');
  const fs = wx.getFileSystemManager(), dir = directory(scope);
  const job = load(dir,scope,fs).find((item)=>item.key===key);
  if (!job) return;
  remove(fs,dir,job);
  publish();
}
function stop(fs: WxFileSystem, dir: string, job: Job, reason: Stop): void {
  try { writeOnce(fs,`${dir}/${job.key}.stop.json`,reason); } catch { /* 不能持久化状态时也不改写已发出的请求。 */ }
}
async function prepare(fs: WxFileSystem, dir: string, job: Job, revision: number): Promise<FrozenCreate> {
  const existing = frozen(fs,dir,job);
  if (existing) return existing;
  const attachmentIds: string[] = [];
  for (const [i,f] of job.files.entries()) {
    const fields: Record<string,string> = {kind:f.kind,uploadKey:f.key};
    if (f.kind === 'voice') fields.durationMs = String(f.durationMs);
    const id = await uploadForSession(revision,filePath(dir,job,i),fields,(raw)=>{
      const {id,status}=objectOf(raw);
      if (!isServerId(id) || (status !== 'STAGED' && status !== 'BOUND')) throw protocolError();
      return id;
    });
    attachmentIds.push(id);
  }
  const change=job.change;
  const body = change?.kind==='edit'
    ? {...job.draft,attachmentIds:change.order.map(ref=>typeof ref==='number'?attachmentIds[ref]:ref)}
    : normalizeDraft({...job.draft,attachmentIds});
  const value = {key:job.key,body,startedAt:Date.now()};
  // 发送前冻结附件编号和正文。编辑和移入回收站始终使用原记录版本。
  writeOnce(fs,`${dir}/${job.key}.send.json`,value);
  return value;
}
export function syncOutbox(): Promise<number> {
  if (flight) return flight;
  const { profile, revision } = sessionView(), scope = offlineScope();
  if (!profile || !scope || isKnownOffline()) return Promise.resolve(0);
  const startedInForeground = foreground;
  const operation = (async () => {
    const fs = wx.getFileSystemManager(), dir = directory(scope);
    let count = 0;
    for (const job of load(dir,scope,fs)) {
      if (sessionView().revision !== revision || isKnownOffline() || (startedInForeground && !foreground)) break;
      if (problem(fs,dir,job)) continue;
      try {
        const change=job.change;
        if (change?.kind==='trash') {
          try { await trashRecord(revision,change.id,change.version); }
          catch (error) {
            // 可能是已成功移除但上一回执丢失。云端记录已不可见，无需再发删除。
            if (!(error instanceof ApiError) || error.status!==404) throw error;
          }
          forgetDetail(scope,change.id);
        } else {
          const value = await prepare(fs,dir,job,revision);
          if (!validWindow(value,job)) { stop(fs,dir,job,'uncertain'); continue; }
          if (change?.kind==='edit') rememberDetail(revision,await editRecord(revision,change.id,change.version,value.body));
          else await createText(revision,value.body,value.key);
        }
        remove(fs,dir,job);
        count++;
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.kind === 'network' || error.kind === 'session' || error.status === 401 || error.status === 429 || error.status >= 500 || error.code === 40903) break;
          if (job.change && (error.code===40901 || error.status===404)) stop(fs,dir,job,'conflict');
          else if (error.code === 40902 || error.kind === 'protocol') stop(fs,dir,job,'uncertain');
          else stop(fs,dir,job,'rejected');
        } else break;
      }
    }
    if (count) publish(true);
    return count;
  })();
  flight = operation.finally(()=>{ flight=undefined; publish(); retryLater(); });
  publish();
  return flight;
}
function retryLater(): void {
  if (!foreground || isKnownOffline() || wake !== undefined || !pendingItems().some((i)=>!i.problem)) return;
  wake = setTimeout(()=>{ wake=undefined; activate(); },25_000);
}
function activate(): void {
  if (!foreground || isKnownOffline()) return;
  void restoreSession().then(()=>foreground ? syncOutbox() : 0).catch(()=>{}).finally(retryLater);
}
export function showOutbox(): void {
  foreground = true;
  if (!initialized) {
    initialized = true;
    subscribeSession(()=>{ publish(); if (sessionView().profile) activate(); });
    wx.onNetworkStatusChange?.(({isConnected})=>{
      networkRevision++; online=isConnected; publish(); if (online) activate();
    });
  }
  publish();
  const check=++networkRevision;
  if (wx.getNetworkType) wx.getNetworkType({
    success:({networkType})=>{
      if (check!==networkRevision || !foreground) return;
      online=networkType!=='none'; publish(); activate();
    }, fail:()=>{ if(check===networkRevision) activate(); },
  });
  else activate();
}
export function hideOutbox(): void {
  foreground=false;
  if (wake!==undefined) { clearTimeout(wake); wake=undefined; }
}
