import { ApiError } from '../../api/http';
import { editRecord, listTags, readRecord } from '../../api/records';
import { cachedDetail, forgetDetail, isReadingUnavailable, offlineLibrary, rememberDetail } from '../../state/offline-cache';
import { isKnownOffline, pendingChange, queueRecordEdit } from '../../state/outbox';
import { RECOGNITION_FIELDS, recognitionKey } from '../../model/recognition-fields';
import type { RecognitionFields } from '../../model/recognition-fields';
import { TYPES } from '../../model/record';
import type { ContentType } from '../../model/record';
import { ask, choosePhotos, notify, showError } from '../../platform/actions';
import { backToInbox, goLogin } from '../../platform/routes';
import { cancelVoice, discardVoice, prepareVoice, startVoice, stopVoice } from '../../platform/voice';
import type { VoiceState } from '../../platform/voice';
import { PageView } from '../../state/page-view';
import { offlineScope, sessionView } from '../../state/session';
import { saveNew } from '../../state/save-new';
import { loadFilePreviews, mediaDraft, openImage, resetMediaDraft, storedFiles } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { readMedia } from '../../state/media-read';
import { resetTextSave, sameTextSave, textSaveFor } from '../../state/text-save';

const view=new PageView();
const accounts=new WeakMap<object,{revision:number;owner?:string;verified:boolean}>();
const emptyDraft={title:'',content:'',note:'',canSave:false,dirty:false,busy:false,retry:false,selecting:false,voiceState:'idle' as VoiceState,
  files:[] as DraftFile[],tagIds:[] as string[],typeIndex:0,
  fieldsOpen:false,fieldsChanged:false,autoRecognized:{} as RecognitionFields,recognitionOverride:{} as RecognitionFields,
  recognitionRows:rowsOf({}, {})};

function rowsOf(auto: RecognitionFields, override: RecognitionFields) {
  return RECOGNITION_FIELDS.map(({key,label}) => ({key,label, value:override[key] ?? auto[key] ?? '',
    manual:override[key] !== undefined}));
}
const typeNames=['自动识别',...TYPES.map(t=>t.label)];

Page({
  data:{...emptyDraft,canEdit:false,editingExisting:false,id:'',version:0,loaded:false,error:'',offlineCopy:false,
    tags:[] as {id:string;name:string;selected:boolean}[],typeNames},
  onLoad(query:{id?:string}) {this.setData({id:query.id||'',editingExisting:Boolean(query.id)});},
  onShow(){
    prepareVoice();
    view.show(this,(account,visible)=>{
      const previous=accounts.get(this), owner=offlineScope()?.userId, verified=Boolean(account.profile);
      const changed=previous?.revision!==account.revision||previous?.owner!==owner;
      const restored=previous&&!previous.verified&&verified&&previous.owner===owner&&previous.revision+1===account.revision;
      accounts.set(this,{revision:account.revision,owner,verified});
      if(changed&&!restored){resetTextSave(this);resetMediaDraft(this);discardVoice(this);if(this.data.dirty)wx.disableAlertBeforeUnload?.({complete:()=>{}});}
      this.setData({canEdit:this.data.editingExisting?Boolean(verified||offlineLibrary()):Boolean(owner),
        ...(changed&&!restored?{...emptyDraft,version:0,error:'',loaded:false,tags:[],offlineCopy:false}:{})});
      if(visible&&(verified||this.data.editingExisting&&this.data.canEdit)&&!this.data.loaded) void this.load();
    });
  },
  onHide(){view.hide(this);discardVoice(this);this.setData({voiceState:'idle'});},
  onUnload(){view.unload(this);discardVoice(this);resetTextSave(this);resetMediaDraft(this);accounts.delete(this);},
  async load(){
    const {profile,revision}=sessionView(), scope=offlineScope(), id=this.data.id;
    if(!scope||!view.visible(this))return;
    const live=view.latest(this), library=offlineLibrary(scope);
    this.setData({error:''});
    if(id&&pendingChange(id)){this.setData({error:'这条记录有待同步修改，请到收纳处理'});return;}
    try {
      let item=id?cachedDetail(id,scope):undefined, tags=library?.tags??[], offlineCopy=!profile||isKnownOffline();
      if(!offlineCopy){
        try {
          const [latest, serverTags]=await Promise.all([id?readRecord(revision,id):null,listTags(revision).catch(()=>tags)]);
          if(!live())return;
          if(latest){item=latest;rememberDetail(revision,latest);}
          tags=serverTags;
        }catch(error){
          if(!live())return;
          if(error instanceof ApiError&&(error.status===404||error.status===403))forgetDetail(scope,id);
          if(!item||!isReadingUnavailable(error))throw error;
          offlineCopy=true;
        }
      }
      if(id&&!item)throw new Error('未下载这条记录，请联网后编辑');
      if(!live())return;
      const files=item?storedFiles(item.attachments):[],tagIds=item?.tagIds||[];
      this.setData({loaded:true,offlineCopy,...(item?{files,tagIds}:{}),tags:tags.map(t=>({...t,selected:tagIds.includes(t.id)})),
        ...(item?{title:item.title,content:item.content,note:item.note,version:item.version,typeIndex:item.contentType+1,
          autoRecognized:item.autoRecognized, recognitionOverride:item.recognitionOverride,
          recognitionRows:rowsOf(item.autoRecognized,item.recognitionOverride),
          canSave:Boolean(item.content.trim()||files.length)}:{})});
      loadFilePreviews(revision,files,(id,local)=>{if(live())this.setData({files:this.data.files.map(f=>f.id===id?{...f,local}:f)});},offlineCopy);
    } catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
  },
  updateDraft(patch:Partial<typeof emptyDraft>){
    if(this.data.busy||this.data.retry||!this.data.canEdit||(this.data.editingExisting&&!this.data.version))return;
    if(!this.data.dirty)wx.enableAlertBeforeUnload?.({message:'还没保存。离开后将丢失本次草稿。'});
    const draft={...this.data,...patch};
    this.setData({...patch,canSave:Boolean(draft.content.trim()||draft.files.length),dirty:true});
  },
  changeTitle(event:MiniInput){this.updateDraft({title:event.detail.value});},
  changeContent(event:MiniInput){this.updateDraft({content:event.detail.value});},
  changeNote(event:MiniInput){this.updateDraft({note:event.detail.value});},
  changeType(event:MiniInput){this.updateDraft({typeIndex:Number(event.detail.value)});},
  toggleFields(){if(this.data.editingExisting&&!this.data.busy)this.setData({fieldsOpen:!this.data.fieldsOpen});},
  changeField(event:MiniInput){
    const key=recognitionKey(event.currentTarget.dataset.key);
    if(!key)return;
    // 空字符串表示明确隐藏误识别的字段；不修改原文。
    const recognitionOverride={...this.data.recognitionOverride,[key]:event.detail.value};
    this.updateDraft({recognitionOverride,fieldsChanged:true,recognitionRows:rowsOf(this.data.autoRecognized,recognitionOverride)});
  },
  resetField(event:MiniEvent){
    const key=recognitionKey(event.currentTarget.dataset.key);
    if(!key)return;
    const recognitionOverride={...this.data.recognitionOverride};
    delete recognitionOverride[key];
    this.updateDraft({recognitionOverride,fieldsChanged:true,recognitionRows:rowsOf(this.data.autoRecognized,recognitionOverride)});
  },
  toggleTag(event:MiniEvent){
    if(this.data.busy||this.data.retry||!this.data.loaded)return;
    const id=String(event.currentTarget.dataset.id),old=this.data.tagIds;
    const tagIds=old.includes(id)?old.filter(t=>t!==id):[...old,id];
    if(tagIds.length>12){notify('每条最多 12 个标签');return;}
    this.updateDraft({tagIds});this.setData({tags:this.data.tags.map(t=>({...t,selected:tagIds.includes(t.id)}))});
  },
  async chooseImages(){
    if(this.data.busy||this.data.retry||this.data.selecting||this.data.voiceState!=='idle')return;
    const attempt=textSaveFor(this);this.setData({selecting:true});
    try{
      const photos=await choosePhotos(9-this.data.files.filter(f=>f.kind==='image').length);
      if(sameTextSave(this,attempt)&&photos.length) this.updateDraft({files:[...this.data.files,
        ...photos.map(f=>({id:f.id,kind:'image' as const,local:f.path,durationMs:0}))]});
    }catch(error){if(view.visible(this))showError(error);}
    finally{if(sameTextSave(this,attempt))this.setData({selecting:false});}
  },
  async captureVoice(){
    if(!view.visible(this)||!this.data.canEdit||this.data.busy||this.data.retry||this.data.selecting||this.data.voiceState!=='idle')return;
    if(this.data.files.some(f=>f.kind==='voice')){notify('移除原语音后可重新录制');return;}
    const attempt=textSaveFor(this);
    await startVoice(this,(voiceState,clip)=>{
      if(!sameTextSave(this,attempt))return;
      this.setData({voiceState});
      if(clip)this.updateDraft({files:[...this.data.files,{id:clip.id,kind:'voice',local:clip.path,durationMs:clip.durationMs}]});
    });
  },
  finishRecording(){stopVoice(this);},
  cancelRecording(){cancelVoice(this);},
  async openMedia(event:MiniEvent<{id:string}>){
    if(this.data.voiceState!=='idle')return;
    const file=this.data.files.find(f=>f.id===event.detail.id); if(!file)return;
    const live=view.latest(this);
    try {
      if(file.kind==='image') await openImage(file,live,this.data.offlineCopy||isKnownOffline());
      else if(file.remote){const local=await readMedia(sessionView().revision,file.remote,this.data.offlineCopy||isKnownOffline());if(live())this.setData({files:this.data.files.map(f=>f.id===file.id?{...f,local}:f)});}
    } catch(error){if(live())showError(error);}
  },
  removeMedia(event:MiniEvent<{id:string}>){
    if(this.data.busy||this.data.retry||this.data.voiceState!=='idle')return;
    mediaDraft(this).remove(sessionView().revision,event.detail.id);
    this.updateDraft({files:this.data.files.filter(f=>f.id!==event.detail.id)});
  },
  async save(){
    const account=sessionView(), scope=offlineScope();
    if(!this.data.canEdit||this.data.busy||this.data.selecting||this.data.voiceState!=='idle'||!this.data.canSave
      ||(this.data.editingExisting&&(!this.data.version||!scope)))return;
    const attempt=textSaveFor(this),{title,content,note,tagIds,typeIndex,id,version,files,fieldsChanged,recognitionOverride}=this.data;
    const current=()=>sameTextSave(this,attempt)&&sessionView().revision===account.revision;
    this.setData({busy:true});
    try{
      const upload=(checkDuplicate=false)=>mediaDraft(this).prepare(account.revision,files,(mediaId,state,progress=0)=>{
        if(current())this.setData({files:this.data.files.map(f=>f.id===mediaId?{...f,state,progress}:f)});
      },checkDuplicate);
      const body={content,title,note,tagIds,sourceType:files.length?2 as const:0 as const,
        ...(typeIndex?{contentType:(typeIndex-1) as ContentType}:{})};
      let result:'online'|'offline'|'cancelled'='online';
      if(id&&scope){
        if(pendingChange(id))throw new Error('这条记录有待同步修改，请到收纳处理');
        const overrides = fieldsChanged ? Object.fromEntries(Object.entries(recognitionOverride).map(([key,value]) => [key,value.trim()])) : undefined;
        const draft={...body,recognitionOverride:overrides};
        let attachmentIds: string[]|undefined;
        let queued=this.data.offlineCopy||!account.profile||isKnownOffline();
        if(!queued){
          try {
            attachmentIds=(await upload()).ids;
            if(!current())return;
            rememberDetail(account.revision,await editRecord(account.revision,id,version,{...draft,attachmentIds}));
          }catch(error){ if(!current()||!isReadingUnavailable(error))throw error; queued=true; }
        }
        if(queued){
          if(!current())return;
          // 回执丢失时沿用已经拿到的附件 ID 和旧记录版本，绝不盲写新版本。
          const queuedFiles=attachmentIds?files.map((file,i)=>({...file,serverId:attachmentIds![i]})):files;
          await queueRecordEdit(scope,{id,version},draft,queuedFiles);
          result='offline';
        }
      } else result=await saveNew(attempt,body,files,upload,current);
      if(result==='cancelled'||!sameTextSave(this,attempt))return;
      resetMediaDraft(this);
      this.setData(emptyDraft);
      const done=()=>{if(view.visible(this)&&sameTextSave(this,attempt)){notify(result==='offline'?'已存本机，待同步':'已保存',true);backToInbox();}};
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
  login(){return goLogin(this);},
});
