import { editRecord, listTags, readRecord } from '../../api/records';
import { TYPES } from '../../model/record';
import type { ContentType } from '../../model/record';
import { ask, choosePhotos, notify, showError } from '../../platform/actions';
import { backToInbox, goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';
import { loadFilePreviews, mediaDraft, openImage, readMedia, resetMediaDraft, storedFiles } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { resetTextSave, sameTextSave, textSaveFor } from '../../state/text-save';

const view=new PageView();
const revisions=new WeakMap<object,number>();
const emptyDraft={title:'',content:'',note:'',canSave:false,dirty:false,busy:false,retry:false,selecting:false,
  files:[] as DraftFile[],tagIds:[] as string[],typeIndex:0};
const typeNames=['自动识别',...TYPES.map(t=>t.label)];

Page({
  data:{...emptyDraft,authenticated:false,editingExisting:false,id:'',version:0,loaded:false,error:'',
    tags:[] as {id:string;name:string;selected:boolean}[],typeNames},
  onLoad(query:{id?:string}) {this.setData({id:query.id||'',editingExisting:Boolean(query.id)});},
  onShow(){
    view.show(this,(account,visible)=>{
      const changed=revisions.get(this)!==account.revision;
      revisions.set(this,account.revision);
      if(changed){resetTextSave(this);resetMediaDraft(this);if(this.data.dirty)wx.disableAlertBeforeUnload?.({complete:()=>{}});}
      this.setData({authenticated:Boolean(account.profile),...(changed?{...emptyDraft,version:0,error:'',loaded:false,tags:[]}:{})});
      if(visible&&account.profile&&!this.data.loaded) void this.load();
    });
  },
  onHide(){view.hide(this);},
  onUnload(){view.unload(this);resetTextSave(this);resetMediaDraft(this);revisions.delete(this);},
  async load(){
    const {profile,revision}=sessionView();
    if(!profile)return;
    const live=view.latest(this);
    this.setData({error:''});
    try {
      const [item,tags]=await Promise.all([this.data.id?readRecord(revision,this.data.id):null,listTags(revision).catch(()=>[])]);
      if(!live())return;
      const files=item?storedFiles(item.attachments):[],tagIds=item?.tagIds||[];
      this.setData({loaded:true,...(item?{files,tagIds}:{}),tags:tags.map(t=>({...t,selected:tagIds.includes(t.id)})),
        ...(item?{title:item.title,content:item.content,note:item.note,version:item.version,typeIndex:item.contentType+1,
          canSave:Boolean(item.content.trim()||files.length)}:{})});
      loadFilePreviews(revision,files,(id,local)=>{if(live())this.setData({files:this.data.files.map(f=>f.id===id?{...f,local}:f)});});
    } catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
  },
  updateDraft(patch:Partial<typeof emptyDraft>){
    if(this.data.busy||this.data.retry||!this.data.authenticated||(this.data.editingExisting&&!this.data.version))return;
    if(!this.data.dirty)wx.enableAlertBeforeUnload?.({message:'还没保存。离开后将丢失本次草稿。'});
    const draft={...this.data,...patch};
    this.setData({...patch,canSave:Boolean(draft.content.trim()||draft.files.length),dirty:true});
  },
  changeTitle(event:MiniInput){this.updateDraft({title:event.detail.value});},
  changeContent(event:MiniInput){this.updateDraft({content:event.detail.value});},
  changeNote(event:MiniInput){this.updateDraft({note:event.detail.value});},
  changeType(event:MiniInput){this.updateDraft({typeIndex:Number(event.detail.value)});},
  toggleTag(event:MiniEvent){
    if(this.data.busy||this.data.retry||!this.data.loaded)return;
    const id=String(event.currentTarget.dataset.id),old=this.data.tagIds;
    const tagIds=old.includes(id)?old.filter(t=>t!==id):[...old,id];
    if(tagIds.length>12){notify('每条最多 12 个标签');return;}
    this.updateDraft({tagIds});this.setData({tags:this.data.tags.map(t=>({...t,selected:tagIds.includes(t.id)}))});
  },
  async chooseImages(){
    if(this.data.busy||this.data.retry||this.data.selecting)return;
    const {revision}=sessionView();this.setData({selecting:true});
    try{
      const photos=await choosePhotos(9-this.data.files.filter(f=>f.kind==='image').length);
      if(revisions.get(this)===revision&&revision===sessionView().revision&&photos.length) this.updateDraft({files:[...this.data.files,
        ...photos.map(f=>({id:f.id,kind:'image' as const,local:f.path,durationMs:0}))]});
    }catch(error){if(view.visible(this))showError(error);}
    finally{if(revisions.get(this)===revision)this.setData({selecting:false});}
  },
  async openMedia(event:MiniEvent<{id:string}>){
    const file=this.data.files.find(f=>f.id===event.detail.id); if(!file)return;
    const live=view.latest(this);
    try {
      if(file.kind==='image') await openImage(file,live);
      else if(file.remote){const local=await readMedia(sessionView().revision,file.remote);if(live())this.setData({files:this.data.files.map(f=>f.id===file.id?{...f,local}:f)});}
    } catch(error){if(live())showError(error);}
  },
  removeMedia(event:MiniEvent<{id:string}>){
    if(this.data.busy||this.data.retry)return;
    mediaDraft(this).remove(sessionView().revision,event.detail.id);
    this.updateDraft({files:this.data.files.filter(f=>f.id!==event.detail.id)});
  },
  async save(){
    const account=sessionView();
    if(!account.profile||this.data.busy||this.data.selecting||!this.data.canSave||(this.data.editingExisting&&!this.data.version))return;
    const attempt=textSaveFor(this),{title,content,note,tagIds,typeIndex,id,version}=this.data;
    this.setData({busy:true});
    try{
      const attachmentIds=await mediaDraft(this).prepare(account.revision,this.data.files,(mediaId,state)=>{
        if(sameTextSave(this,attempt))this.setData({files:this.data.files.map(f=>f.id===mediaId?{...f,state}:f)});
      });
      if(!sameTextSave(this,attempt))return;
      const body={content,title,note,tagIds,attachmentIds,sourceType:attachmentIds.length?2 as const:0 as const,
        ...(typeIndex?{contentType:(typeIndex-1) as ContentType}:{})};
      if(id)await editRecord(account.revision,id,version,body);
      else await attempt.submit(account.revision,body);
      if(!sameTextSave(this,attempt))return;
      resetMediaDraft(this);
      this.setData(emptyDraft);
      const done=()=>{if(view.visible(this)&&sameTextSave(this,attempt)){notify('已保存',true);backToInbox();}};
      if(wx.disableAlertBeforeUnload)wx.disableAlertBeforeUnload({complete:done});else done();
    } catch(error){if(sameTextSave(this,attempt)){this.setData({retry:attempt.canRetry()});if(view.visible(this))showError(error);}}
    finally{if(sameTextSave(this,attempt))this.setData({busy:false});}
  },
  async abandonRetry(){
    const attempt=textSaveFor(this);
    if(!this.data.retry||this.data.busy||!await ask('放弃重试','上次保存可能已成功，请先在收纳列表核对。','放弃重试'))return;
    if(!sameTextSave(this,attempt)||this.data.busy)return;
    attempt.abandon();this.setData({retry:false});
  },
  login(){goLogin();},
});
