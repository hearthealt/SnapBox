import { isServerId } from '../api/fields';
import { ApiError } from '../api/http';
import { listRecords, listTags, readRecord, recordDetailOf } from '../api/records';
import type { RecordFilter, TextDetail } from '../api/records';
import type { Tag } from '../model/record';
import { downloadForSession, offlineScope, sessionView } from './session';
import type { OfflineScope } from './session';

const META = 'library.json';
const RECORD = /^r-([1-9]\d{0,18})\.json$/;
const MEDIA = /^m-([1-9]\d{0,18})-([ot])\.(?:jpg|mp3)$/;
const MEDIA_API = /^\/api\/v1\/attachments\/([1-9]\d{0,18})\/content(\?variant=thumb)?$/;
const RECORD_BYTES = 32 * 1024 * 1024;
const MEDIA_BYTES = 70 * 1024 * 1024;
interface Library { zone: string; tags: Tag[]; complete: boolean }
export interface OfflineProgress { records: number; missingFiles: number }

function directory(scope: OfflineScope): string {
  if (!isServerId(scope.userId) || !['develop','trial','release'].includes(scope.envVersion)) throw new Error('本机账号无效');
  const encode = (text: string) => text.split('').map(char => char.charCodeAt(0).toString(16).padStart(4,'0')).join('');
  return `${wx.env.USER_DATA_PATH}/snapbox-offline-v1/${encode(scope.appId)}/${scope.envVersion}/${encode(scope.origin)}/${scope.userId}`;
}
function fs() { return wx.getFileSystemManager(); }
function read<T>(path: string): T | undefined {
  try { return JSON.parse(fs().readFileSync(path,'utf8')) as T; } catch { return undefined; }
}
function size(path: string): number { try { return fs().statSync(path).size; } catch { return 0; } }
function files(dir: string): string[] { try { return fs().readdirSync(dir); } catch { return []; } }
function drop(path: string): boolean {
  try { fs().unlinkSync(path); return true; } catch { return !size(path); }
}
function totalBytes(dir: string, pattern: RegExp): number {
  return files(dir).reduce((bytes,name) => pattern.test(name) ? bytes+size(`${dir}/${name}`) : bytes,0);
}
function mediumName(path: string, voice = false): string | undefined {
  const found=MEDIA_API.exec(path);
  if (found) return `m-${found[1]}-${found[2]?'t':'o'}.${voice?'mp3':'jpg'}`;
}
export function offlineLibrary(scope = offlineScope()): Library | undefined {
  if (!scope) return;
  try {
    const value=read<Library>(`${directory(scope)}/${META}`);
    if (value && typeof value.zone==='string' && value.zone.length<=64 && Array.isArray(value.tags) && value.tags.length<=100
      && value.tags.every(tag => tag && isServerId(tag.id) && typeof tag.name==='string')) return value;
  } catch { /* 微信文件系统不可用时，不显示本地记录。 */ }
}
export function isReadingUnavailable(error: unknown): boolean {
  return error instanceof ApiError && (error.kind==='network' || error.status>=500);
}
export function cachedDetail(id: string, scope = offlineScope()): TextDetail | undefined {
  if (!scope || !isServerId(id) || !offlineLibrary(scope)) return;
  return readDetail(directory(scope),id);
}
function readDetail(dir: string,id: string): TextDetail | undefined {
  try { return recordDetailOf(read(`${dir}/r-${id}.json`),id); } catch { return undefined; }
}
function writeRecord(dir: string,item: TextDetail): boolean {
  const path=`${dir}/r-${item.id}.json`;
  const old=readDetail(dir,item.id);
  if (old && old.version>item.version) return true;
  // 不保存微信模板和投递状态；离线副本不能发起订阅或投递。
  const {wechatReminderTemplateId, wechatReminderStatus, ...detail}=item;
  void wechatReminderTemplateId; void wechatReminderStatus;
  const body=JSON.stringify({...detail,recognizedData:item.autoRecognized});
  if (body.length*3 + totalBytes(dir,RECORD)-size(path)>RECORD_BYTES) return false;
  // 缓存损坏可重新下载；待同步写入使用另一个独立目录，绝不依赖此文件写成功。
  try { fs().writeFileSync(path,body,'utf8'); return true; } catch { return false; }
}
export function rememberDetail(revision: number,item: TextDetail): void {
  const scope=offlineScope();
  if (!scope || sessionView().revision!==revision || !offlineLibrary(scope)) return;
  try { writeRecord(directory(scope),item); } catch { /* 缓存失败不改变在线结果。 */ }
}
export function forgetDetail(scope: OfflineScope | null,id: string): void {
  if (!scope || !isServerId(id) || !offlineLibrary(scope)) return;
  drop(`${directory(scope)}/r-${id}.json`);
}
export function cachedMedia(path: string, scope = offlineScope()): string | undefined {
  if (!scope || !offlineLibrary(scope)) return;
  const name=mediumName(path);
  if (!name) return;
  const target=`${directory(scope)}/${name}`;
  const voice=target.replace(/\.jpg$/,'.mp3');
  return size(target)?target:size(voice)?voice:undefined;
}
function writeMedia(dir: string,name: string,temp: string): boolean {
  const path=`${dir}/${name}`, bytes=size(temp);
  if (!bytes || totalBytes(dir,MEDIA)+bytes-size(path)>MEDIA_BYTES) return false;
  try { fs().copyFileSync(temp,path); return true; } catch { return false; }
}
export function rememberMedia(revision: number,path: string,temp: string): void {
  const scope=offlineScope();
  if (!scope || sessionView().revision!==revision || !offlineLibrary(scope) || cachedMedia(path,scope)) return;
  const name=mediumName(path,/\.mp3(?:$|\?)/i.test(temp));
  if (name) writeMedia(directory(scope),name,temp);
}

/** 清除仅供浏览的副本，绝不删除另一个目录中尚未提交的编辑/删除任务。 */
export function clearOfflineLibrary(scope: OfflineScope | null): boolean {
  if (!scope) return true;
  try {
    const dir=directory(scope);
    const result=files(dir).filter(name => name===META || RECORD.test(name) || MEDIA.test(name)).map(name=>drop(`${dir}/${name}`));
    return result.every(Boolean);
  } catch { return false; }
}

export async function downloadOfflineLibrary(revision: number, visible: () => boolean,
    progress: (current: OfflineProgress) => void): Promise<OfflineProgress> {
  const scope=offlineScope(), account=sessionView();
  const live=()=>visible() && sessionView().revision===revision;
  if (!scope || !account.profile || account.revision!==revision || !live()) throw new Error('请先联网登录');
  const tags=await listTags(revision);
  if (!live()) throw new Error('已停止下载');
  const dir=directory(scope);
  try { fs().accessSync(dir); } catch { fs().mkdirSync(dir,true); }
  const library: Library={zone:account.profile.zoneId,tags,complete:false};
  fs().writeFileSync(`${dir}/${META}`,JSON.stringify(library),'utf8');
  const kept=new Set<string>(), mediaKept=new Set<string>();
  let records=0, missingFiles=0;
  for (const status of [undefined,2]) {
    let cursor: string | undefined;
    do {
      if (!live()) throw new Error('已停止下载');
      const page=await listRecords(revision,50,cursor,{status});
      for (const row of page.items) {
        if (!live()) throw new Error('已停止下载');
        if (kept.has(row.id)) continue;
        let detail: TextDetail;
        try { detail=await readRecord(revision,row.id); } catch (error) {
          if (error instanceof ApiError && error.status===404) continue;
          throw error;
        }
        if (!live()) throw new Error('已停止下载');
        if (!writeRecord(dir,detail)) throw new Error('本机文字空间不足，已下载的副本可用');
        kept.add(row.id); records++;
        for (const attachment of detail.attachments) {
          let found=true;
          for (const path of [attachment.path,attachment.thumbnailPath]) {
            if (!path || !live()) continue;
            const name=mediumName(path,attachment.kind==='voice')!;
            mediaKept.add(name);
            if (cachedMedia(path,scope)) continue;
            try {
              const temp=await downloadForSession(revision,path);
              try { if (live() && !writeMedia(dir,name,temp)) found=false; }
              finally { drop(temp); }
            } catch (error) {
              if (!live() || isReadingUnavailable(error)) throw error;
              found=false;
            }
          }
          if (!found) missingFiles++;
        }
        if (live()) progress({ records,missingFiles });
      }
      cursor=page.nextCursor ?? undefined;
    } while(cursor);
  }
  if (!live()) throw new Error('已停止下载');
  for (const name of files(dir)) {
    const record=RECORD.exec(name);
    if ((record && !kept.has(record[1])) || (MEDIA.test(name) && !mediaKept.has(name))) drop(`${dir}/${name}`);
  }
  fs().writeFileSync(`${dir}/${META}`,JSON.stringify({...library,complete:true}),'utf8');
  return {records,missingFiles};
}

export function searchOfflineLibrary(query: RecordFilter, scope = offlineScope()): TextDetail[] {
  const library=offlineLibrary(scope);
  if (!scope || !library) return [];
  const dir=directory(scope), tags=new Map(library.tags.map(tag=>[tag.id,tag.name]));
  const match=(value: string) => value.normalize('NFKC').toLowerCase();
  const keyword=match(query.keyword ?? '');
  const start=query.startAt?Date.parse(query.startAt):-Infinity, end=query.endAt?Date.parse(query.endAt):Infinity;
  const rows: TextDetail[]=[];
  for (const name of files(dir)) {
    const id=RECORD.exec(name)?.[1];
    if (!id) continue;
    const item=readDetail(dir,id);
    if (!item || (query.status===undefined ? item.status===2 : item.status!==query.status)
      || (query.favorite!==undefined && item.favorite!==query.favorite)
      || (query.contentType!==undefined && item.contentType!==query.contentType)
      || (query.tagId && !item.tagIds.includes(query.tagId))) continue;
    const time=Date.parse(item.createdAt);
    if (time<start || time>=end) continue;
    if (keyword && ![item.title,item.content,item.note,...item.tagIds.map(tag=>tags.get(tag)??''),...Object.values(item.recognized)]
      .some(value=>match(value).includes(keyword))) continue;
    const image=item.attachments.find(file=>file.kind==='image');
    rows.push({...item,coverPath:image?.thumbnailPath});
  }
  return rows.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt) || b.id.length-a.id.length || (a.id<b.id?1:a.id>b.id?-1:0));
}
