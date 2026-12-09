import type { RecordDuplicate, ServerAttachment } from '../api/records';
import { requestForSession, sessionView } from './session';
import { newWriteKey } from '../platform/write-key';
import { notify } from '../platform/actions';
import { ATTACHMENT_UPLOAD_LIMIT, uploadAttachment } from './attachment-upload';
import { readMedia } from './media-read';

export interface DraftFile {
  id: string; kind: 'image'|'voice'; local: string; durationMs: number;
  serverId?: string; remote?: string; thumbnail?: string;
  state?: 'uploading'|'ready'|'failed';
  progress?: number;
}
export interface PreparedMedia { ids: string[]; duplicateMatches?: RecordDuplicate[] }
export function storedFiles(source:ServerAttachment[]):DraftFile[] {
  return source.map(file=>({id:file.id,kind:file.kind,local:'',durationMs:file.durationMs,
    serverId:file.id,remote:file.path,thumbnail:file.thumbnailPath}));
}

// 编辑器或首页的暂存只在内存里；未知结果用同一个上传 UUID 重试。
class MediaDraft {
  private readonly receipts=new Map<string,{key:string; serverId?:string}>();
  async prepare(revision:number,files:DraftFile[],onState:(id:string,state:DraftFile['state'],progress?:number)=>void,
      checkDuplicate=false):Promise<PreparedMedia> {
    const prepared:PreparedMedia={ids:new Array<string>(files.length)};
    let next=0, failed=false, firstError:unknown;
    const worker=async()=>{
      while (!failed && next<files.length) {
        const i=next++, file=files[i];
        try {
          if (file.serverId) { prepared.ids[i]=file.serverId; continue; }
          let receipt=this.receipts.get(file.id);
          if (!receipt) { receipt={key:await newWriteKey()}; this.receipts.set(file.id,receipt); }
          if (receipt.serverId) { prepared.ids[i]=receipt.serverId; continue; }
          if (failed) return;
          onState(file.id,'uploading');
          const result=await uploadAttachment(revision,file.local,file.kind,receipt.key,file.durationMs,
            {checkDuplicate:checkDuplicate && files.length===1,stillNeeded:()=>!failed,
              onProgress:progress=>onState(file.id,'uploading',progress)});
          receipt.serverId=result.id;
          prepared.ids[i]=result.id; // 完成顺序不改变收纳中的图片顺序。
          prepared.duplicateMatches=result.duplicateMatches;
          onState(file.id,'ready');
        } catch (error) {
          if (!failed) { failed=true; firstError=error; }
          onState(file.id,'failed');
        }
      }
    };
    // 一项失败后不再启动剩余附件；等已发出的附件收敛并保留回执，才回到草稿或离线队列。
    await Promise.all(Array.from({length:Math.min(files.length,ATTACHMENT_UPLOAD_LIMIT)},worker));
    if (failed) throw firstError;
    return prepared;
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

export function loadFilePreviews(revision:number,files:DraftFile[],update:(id:string,local:string)=>void,localOnly=false):void {
  for(const file of files) {
    const path=file.kind==='voice'?file.remote:file.thumbnail;
    if(path&&!file.local) void readMedia(revision,path,localOnly,'preview').then(local=>update(file.id,local)).catch(()=>{});
  }
}
export async function openImage(file:DraftFile,stillVisible:()=>boolean,localOnly=false,withMenu=false):Promise<void> {
  const {revision}=sessionView();
  // 离线也不能把列表缩略图交给原图预览菜单，否则长按保存会得到模糊版本。
  const path=file.remote?await readMedia(revision,file.remote,localOnly):file.local;
  if(path&&stillVisible()&&revision===sessionView().revision) {
    wx.previewImage({urls:[path],current:path,...(withMenu?{showmenu:true}:{}),fail:()=>notify('图片无法预览')});
  }
}
