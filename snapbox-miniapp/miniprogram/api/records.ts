import { isInstant, isServerId } from './fields';
import { objectOf, protocolError } from './http';
import { requestForSession } from '../state/session';
import { recognitionFields } from '../model/recognition-fields';
import type { RecognitionFields } from '../model/recognition-fields';
import { reminderRepeatOf } from '../model/reminder';
import type { ReminderRepeat } from '../model/reminder';
import type { ContentType, RecordStatus, Tag } from '../model/record';

export interface TextDraft {
  content: string; title?: string; note?: string; sourceType: 0 | 1 | 2;
  attachmentIds?: string[]; tagIds?: string[]; contentType?: ContentType; recognitionOverride?: RecognitionFields;
}
export interface CreatedRecord {
  id: string; title: string; contentType: ContentType; status: RecordStatus; version: number; createdAt: string;
}
export interface RecordSummary extends CreatedRecord {
  favorite: boolean; excerpt: string; attachmentCount: number; coverPath?: string; remindAt?: string;
  reminderRepeat?: ReminderRepeat; lastRemindedAt?: string;
}
export interface RecordDuplicate { id: string; title: string; status: RecordStatus }
export type BatchAction = 'archive' | 'trash';
export interface BatchTarget { id: string; version: number }
export interface ServerAttachment {
  id: string; kind: 'image' | 'voice'; path: string; thumbnailPath?: string; durationMs: number;
}
const WECHAT_REMINDER_STATES = ['PENDING', 'SENDING', 'SENT', 'FAILED', 'UNKNOWN', 'EXPIRED'] as const;
export type WechatReminderStatus = typeof WECHAT_REMINDER_STATES[number];
export interface TextDetail extends RecordSummary {
  content: string; note: string; updatedAt: string; zoneId: string; attachments: ServerAttachment[];
  tagIds: string[]; recognized: Record<string,string>; autoRecognized: RecognitionFields; recognitionOverride: RecognitionFields;
  wechatReminderTemplateId?: string; wechatReminderStatus?: WechatReminderStatus;
  reminderFirstAt?: string; reminderZone?: string;
}
export interface RecordPage { items: RecordSummary[]; nextCursor: string | null }
export interface RecordFilter { keyword?: string; contentType?: number; status?: number; favorite?: boolean; tagId?: string; startAt?: string; endAt?: string }
export interface TrashItem { id: string; title: string; version: number; deletedAt: string; purgeAfter: string }

function recordPath(id: string): string {
  if (!isServerId(id)) throw new Error('记录不存在或已不可访问');
  return '/api/v1/records/'+id;
}
function createdOf(value: unknown): CreatedRecord {
  const { id, title, contentType, status, version, createdAt } = objectOf(value);
  if (!isServerId(id) || typeof title !== 'string' || !isInstant(createdAt)
      || typeof version !== 'number' || !Number.isInteger(version) || version < 1
      || typeof contentType !== 'number' || !Number.isInteger(contentType) || contentType < 0 || contentType > 7
      || (status !== 0 && status !== 1 && status !== 2)) throw protocolError();
  return { id, title, contentType: contentType as ContentType, status, version, createdAt };
}
function summaryOf(value: unknown): RecordSummary {
  const row=objectOf(value);
  const {favorite,excerpt,attachmentCount,coverPath,remindAt}=row;
  if (typeof favorite!=='boolean'||typeof excerpt!=='string'||typeof attachmentCount!=='number'||!Number.isInteger(attachmentCount)||attachmentCount<0
    || (coverPath!=null && (typeof coverPath!=='string'||!/^\/api\/v1\/attachments\/[1-9][0-9]{0,18}\/content\?variant=thumb$/.test(coverPath)))
    || (remindAt!=null && !isInstant(remindAt))) throw protocolError();
  const reminderRepeat=reminderRepeatOf(row.reminderRepeat);
  return {...createdOf(row),favorite,excerpt,attachmentCount,coverPath:coverPath??undefined,remindAt:remindAt??undefined,
    ...(reminderRepeat ? {reminderRepeat} : {}), ...(isInstant(row.lastRemindedAt) ? {lastRemindedAt:row.lastRemindedAt} : {})};
}
function mediaOf(value: unknown): ServerAttachment {
  const {id,kind,path,thumbnailPath,durationMs}=objectOf(value);
  if (!isServerId(id)||(kind!=='image'&&kind!=='voice')||path!=='/api/v1/attachments/'+id+'/content'
      || (kind==='image' && thumbnailPath!==path+'?variant=thumb') || (kind==='voice' && thumbnailPath!=null)
      || typeof durationMs!=='number'||!Number.isInteger(durationMs)||durationMs<0||durationMs>60_000) throw protocolError();
  return {id,kind,path,thumbnailPath:typeof thumbnailPath==='string'?thumbnailPath:undefined,durationMs};
}
export function recordDetailOf(value: unknown,id: string): TextDetail {
  const row=objectOf(value);
  const {content,note,updatedAt,zoneId,attachments,tagIds}=row;
  const summary=summaryOf(row);
  if(summary.id!==id||typeof content!=='string'||typeof note!=='string'||!isInstant(updatedAt)||typeof zoneId!=='string'
    || (attachments!=null && (!Array.isArray(attachments)||attachments.length>10))
    || (tagIds!=null && (!Array.isArray(tagIds)||tagIds.length>12||!tagIds.every(isServerId)))) throw protocolError();
  const autoRecognized = recognitionFields(row.recognizedData), recognitionOverride = recognitionFields(row.recognitionOverride);
  const recognized = { ...autoRecognized, ...recognitionOverride };
  // 旧服务端没有订阅配置；即使值格式不合法也只退回站内提醒。
  const rawTemplate = row.wechatReminderTemplateId;
  const wechatReminderTemplateId = typeof rawTemplate === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(rawTemplate) ? rawTemplate : undefined;
  const wechatReminderStatus = WECHAT_REMINDER_STATES.find((status) => status === row.wechatReminderStatus);
  return {...summary,content,note,updatedAt,zoneId,wechatReminderTemplateId,wechatReminderStatus,
    ...(isInstant(row.reminderFirstAt)?{reminderFirstAt:row.reminderFirstAt}:{}),
    ...(typeof row.reminderZone==='string' && row.reminderZone.length<=64?{reminderZone:row.reminderZone}:{}),attachments:Array.isArray(attachments)?attachments.map(mediaOf):[],tagIds:tagIds as string[]|undefined||[],recognized,autoRecognized,recognitionOverride};
}
function decodePage<T>(value: unknown,limit: number,cursor: string|undefined,decode:(row:unknown)=>T): {items:T[];nextCursor:string|null} {
  const {items,nextCursor}=objectOf(value);
  if(!Array.isArray(items)||items.length>limit||(nextCursor!==null&&(typeof nextCursor!=='string'||!nextCursor||nextCursor===cursor))) throw protocolError();
  return {items:items.map(decode),nextCursor};
}
export function listRecords(revision:number,limit:number,cursor?:string,filter:RecordFilter={}):Promise<RecordPage> {
  let query='?limit='+limit+(cursor?'&cursor='+encodeURIComponent(cursor):'');
  for(const [key,value] of Object.entries(filter)) if(value!==undefined && value!=='') query+='&'+key+'='+encodeURIComponent(String(value));
  return requestForSession(revision,'/api/v1/records'+query,{},value=>decodePage(value,limit,cursor,summaryOf));
}
export function readRecord(revision:number,id:string):Promise<TextDetail> {
  if (!isServerId(id)) return Promise.reject(new Error('记录不存在或已不可访问'));
  return requestForSession(revision,recordPath(id),{},value=>recordDetailOf(value,id));
}
export function findDuplicates(revision:number,content:string,attachmentIds:string[]):Promise<RecordDuplicate[]> {
  return requestForSession(revision,'/api/v1/records/duplicates',{method:'POST',body:{content,attachmentIds},timeoutMs:2500},duplicatesOf);
}
export function duplicatesOf(value:unknown):RecordDuplicate[] {
  if (!Array.isArray(value) || value.length>5) throw protocolError();
  return value.map(raw=>{
    const {id,title,status}=objectOf(raw);
    if (!isServerId(id) || typeof title!=='string' || (status!==0 && status!==1 && status!==2)) throw protocolError();
    return {id,title,status};
  });
}
export function batchRecords(revision:number,action:BatchAction,records:BatchTarget[]):Promise<number> {
  return requestForSession(revision,'/api/v1/records/batch',{method:'POST',body:{action,records}},value=>{
    const {updated}=objectOf(value);
    if (typeof updated!=='number' || !Number.isSafeInteger(updated) || updated<0 || updated>records.length) throw protocolError();
    return updated;
  });
}
export function createText(revision:number,body:TextDraft,key:string):Promise<CreatedRecord> {
  return requestForSession(revision,'/api/v1/records',{method:'POST',body,idempotencyKey:key},createdOf);
}
export function editRecord(revision:number,id:string,version:number,body:TextDraft):Promise<TextDetail> {
  return requestForSession(revision,recordPath(id),{method:'PUT',recordVersion:version,body},value=>recordDetailOf(value,id));
}
export function changeRecord(revision:number,id:string,version:number,action:'status'|'favorite'|'reminder'|'restore',body?:object):Promise<TextDetail> {
  return requestForSession(revision,recordPath(id)+'/'+action,{method:action==='reminder'&&!body?'DELETE':'PUT',recordVersion:version,body},value=>recordDetailOf(value,id));
}
export function trashRecord(revision:number,id:string,version:number,permanent=false):Promise<void> {
  return requestForSession(revision,recordPath(id)+(permanent?'/permanent':''),{method:'DELETE',recordVersion:version},()=>undefined);
}
export function listTrash(revision:number,cursor?:string) {
  return requestForSession(revision,'/api/v1/trash/records?limit=30'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{},value=>decodePage(value,30,cursor,trashOf));
}
function trashOf(value:unknown):TrashItem {
  const {id,title,version,deletedAt,purgeAfter}=objectOf(value);
  if(!isServerId(id)||typeof title!=='string'||typeof version!=='number'||!Number.isInteger(version)||version<1||!isInstant(deletedAt)||!isInstant(purgeAfter)) throw protocolError();
  return {id,title,version,deletedAt,purgeAfter};
}
export function listReminders(revision:number):Promise<RecordSummary[]> {
  return requestForSession(revision,'/api/v1/reminders',{},value=>{
    if(!Array.isArray(value)||value.length>100) throw protocolError();
    return value.map(summaryOf);
  });
}
function tagOf(value:unknown):Tag {
  const {id,name}=objectOf(value);
  if(!isServerId(id)||typeof name!=='string') throw protocolError();
  return {id,name};
}
export function listTags(revision:number):Promise<Tag[]> {
  return requestForSession(revision,'/api/v1/tags',{},value=>{
    if(!Array.isArray(value)||value.length>100) throw protocolError();
    return value.map(tagOf);
  });
}
export function saveTag(revision:number,name:string,id?:string):Promise<Tag> {
  if(id&&!isServerId(id)) return Promise.reject(new Error('标签不存在'));
  return requestForSession(revision,'/api/v1/tags'+(id?'/'+id:''),{method:id?'PUT':'POST',body:{name}},tagOf);
}
export function deleteTag(revision:number,id:string):Promise<void> {
  if(!isServerId(id)) return Promise.reject(new Error('标签不存在'));
  return requestForSession(revision,'/api/v1/tags/'+id,{method:'DELETE'},()=>undefined);
}
