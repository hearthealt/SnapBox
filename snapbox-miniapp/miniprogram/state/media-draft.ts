import { isServerId } from '../api/fields';
import { objectOf, protocolError } from '../api/http';
import type { ServerAttachment } from '../api/records';
import { downloadForSession, requestForSession, sessionView, uploadForSession } from './session';
import { newWriteKey } from '../platform/write-key';
import { notify } from '../platform/actions';
import { cachedMedia, rememberMedia } from './offline-cache';

export interface DraftFile {
  id: string; kind: 'image'|'voice'; local: string; durationMs: number;
  serverId?: string; remote?: string; thumbnail?: string;
  state?: 'uploading'|'ready'|'failed';
}
export function storedFiles(source:ServerAttachment[]):DraftFile[] {
  return source.map(file=>({id:file.id,kind:file.kind,local:'',durationMs:file.durationMs,
    serverId:file.id,remote:file.path,thumbnail:file.thumbnailPath}));
}

// 编辑器或首页的暂存只在内存里；未知结果用同一个上传 UUID 重试。
class MediaDraft {
  private readonly receipts=new Map<string,{key:string; serverId?:string}>();
  async prepare(revision:number,files:DraftFile[],onState:(id:string,state:DraftFile['state'])=>void):Promise<string[]> {
    const ids:string[]=[];
    for (const file of files) {
      if(file.serverId) { ids.push(file.serverId); continue; }
      let receipt=this.receipts.get(file.id);
      if(!receipt) { receipt={key:await newWriteKey()}; this.receipts.set(file.id,receipt); }
      if(receipt.serverId) { ids.push(receipt.serverId); continue; }
      onState(file.id,'uploading');
      try {
        const fields:Record<string,string>={uploadKey:receipt.key,kind:file.kind};
        if(file.kind==='voice') fields.durationMs=String(file.durationMs);
        const id=await uploadForSession(revision,file.local,fields,value=>{
          const {id,status}=objectOf(value);
          if(!isServerId(id)||(status!=='STAGED'&&status!=='BOUND')) throw protocolError();
          return id;
        });
        receipt.serverId=id; ids.push(id); onState(file.id,'ready');
      } catch(error) { onState(file.id,'failed'); throw error; }
    }
    return ids;
  }
  remove(revision:number,id:string):void {
    const item=this.receipts.get(id); this.receipts.delete(id);
    if(item?.serverId) void requestForSession(revision,'/api/v1/attachments/'+item.serverId,{method:'DELETE'},()=>undefined)
      .catch(()=>{ /* 到期后服务端仍会清理。 */ });
  }
}
const drafts=new WeakMap<object,MediaDraft>();
export function mediaDraft(page:object):MediaDraft {
  let value=drafts.get(page);
  if(!value) {value=new MediaDraft();drafts.set(page,value);}
  return value;
}
export function resetMediaDraft(page:object):void { drafts.delete(page); }

let active=0;
const waiting:(()=>void)[]=[];
export function readMedia(revision:number,path:string,localOnly=false):Promise<string> {
  const local=revision===sessionView().revision?cachedMedia(path):undefined;
  if (local) return Promise.resolve(local);
  if (localOnly) return Promise.reject(new Error('未下载此附件，请联网查看'));
  return new Promise((resolve,reject)=>{
    const run=()=>{
      active++;
      void downloadForSession(revision,path).then(temp=>{ rememberMedia(revision,path,temp); return temp; }).then(resolve,reject).finally(()=>{ active--;waiting.shift()?.(); });
    };
    if(active<3) run(); else waiting.push(run);
  });
}
export function loadFilePreviews(revision:number,files:DraftFile[],update:(id:string,local:string)=>void,localOnly=false):void {
  for(const file of files) {
    const path=file.kind==='voice'?file.remote:file.thumbnail;
    if(path&&!file.local) void readMedia(revision,path,localOnly).then(local=>update(file.id,local)).catch(()=>{});
  }
}
export async function openImage(file:DraftFile,stillVisible:()=>boolean,localOnly=false,withMenu=false):Promise<void> {
  const {revision}=sessionView();
  const path=file.remote?await readMedia(revision,file.remote,localOnly).catch(error=>{ if(localOnly&&file.local)return file.local; throw error; }):file.local;
  if(path&&stillVisible()&&revision===sessionView().revision) {
    wx.previewImage({urls:[path],current:path,...(withMenu?{showmenu:true}:{}),fail:()=>notify('图片无法预览')});
  }
}
