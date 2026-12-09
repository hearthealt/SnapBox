import { isServerId } from '../api/fields';
import { objectOf, protocolError } from '../api/http';
import { duplicatesOf } from '../api/records';
import type { RecordDuplicate } from '../api/records';
import { uploadForSession } from './session';

export const ATTACHMENT_UPLOAD_LIMIT = 2;
let used = 0;
const waiting: (() => void)[] = [];

interface UploadedAttachment { id: string; duplicateMatches?: RecordDuplicate[] }
interface UploadOptions { checkDuplicate?: boolean; stillNeeded?: ()=>boolean; onProgress?: (progress:number)=>void }

async function acquire(): Promise<void> {
  if (used < ATTACHMENT_UPLOAD_LIMIT) used++;
  else await new Promise<void>(resolve => waiting.push(resolve));
}

/** 前台保存和后台同步共用两条上传通道，不一起挤占服务端的图片解码位。 */
export async function uploadAttachment(revision:number, local:string, kind:'image'|'voice', key:string,
    durationMs:number, {checkDuplicate,stillNeeded,onProgress}:UploadOptions={}):Promise<UploadedAttachment> {
  await acquire();
  try {
    if (stillNeeded?.()===false) throw new Error('本次上传已停止');
    const fields:Record<string,string> = {kind,uploadKey:key};
    if (kind === 'voice') fields.durationMs = String(durationMs);
    if (checkDuplicate) fields.checkDuplicate = 'true';
    return await uploadForSession(revision,local,fields,value=>{
      const {id,status,duplicateMatches}=objectOf(value);
      if (!isServerId(id) || (status!=='STAGED' && status!=='BOUND')) throw protocolError();
      const result:UploadedAttachment = {id};
      if (checkDuplicate && duplicateMatches !== undefined) {
        // 重复提示是可选信息；异常或旧版未返回时，保存流程使用兼容的单独查询。
        try { result.duplicateMatches = duplicatesOf(duplicateMatches); } catch { /* 保留已上传的附件编号。 */ }
      }
      return result;
    },onProgress);
  } finally {
    const next=waiting.shift();
    if (next) next();
    else used--;
  }
}
