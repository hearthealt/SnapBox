import { ApiError } from '../../api/http';
import { listRecognitions, startRecognition } from '../../api/recognition';
import type { Recognition, TextStatus } from '../../api/recognition';
import { changeRecord, listTags, readRecord, trashRecord } from '../../api/records';
import type { TextDetail, WechatReminderStatus } from '../../api/records';
import { friendlyTime, STATUS, TYPES } from '../../model/record';
import { reminderRepeatOf, repeatLabel } from '../../model/reminder';
import { ask, copyText, notify, pick, showError } from '../../platform/actions';
import { showImageMenu } from '../../platform/image-menu';
import { backToInbox, editor, goLogin } from '../../platform/routes';
import { requestReminderSubscription } from '../../platform/reminder-subscription';
import { shareRecordText } from '../../platform/share';
import { loadFilePreviews, openImage, storedFiles } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { readMedia } from '../../state/media-read';
import { PageView } from '../../state/page-view';
import { cachedDetail, forgetDetail, isReadingUnavailable, offlineLibrary, rememberDetail } from '../../state/offline-cache';
import { isKnownOffline, pendingChange, queueRecordTrash } from '../../state/outbox';
import { offlineScope, sessionView } from '../../state/session';

const view=new PageView();
const details=new WeakMap<object,TextDetail>();
const imageMenus=new WeakMap<object,object>();
const consentDraft=new WeakMap<object,{item:TextDetail;at:string;templateId:string}>();
const reminderChecks=new WeakMap<object,{timer?:TimerId}>();
interface RecognitionWatch {id:string;revision:number;signature:string;busy:boolean;polls:number;timer?:TimerId;items:Recognition[]}
const recognitionWatches=new WeakMap<object,RecognitionWatch>();
const textState: Record<TextStatus,string> = {NONE:'',PENDING:'等待处理',RUNNING:'处理中',READY:'',EMPTY:'未识别出文字',FAILED:'识别失败'};
interface RecognitionRow extends Recognition {name:string;stateLabel:string;action:string}
const REMINDER_CHECK_INTERVAL=6_000;
const REMINDER_CHECK_WINDOW=3*60_000;
const MAX_TIMER_DELAY=2_147_483_647;
const deliveryLabel:Record<WechatReminderStatus,string>={PENDING:'微信待发送',SENDING:'微信发送中',SENT:'微信已受理',
  FAILED:'微信发送失败',EXPIRED:'微信投递已过期',UNKNOWN:'微信结果未确认'};
const noticeLabel=(item:TextDetail,status?:WechatReminderStatus)=>status?(repeatLabel(item.reminderRepeat)?'首次·':'')+deliveryLabel[status]:'';
const isWaiting=(status?:WechatReminderStatus)=>status==='PENDING'||status==='SENDING';
const label:Record<string,string>={url:'链接',phone:'电话',address:'地址',date:'日期',amount:'金额'};
const empty={record:null as (TextDetail&{icon:string;timestamp:string;displayZone:string;statusLabel:string;reminderLabel:string;wechatLabel:string;wechatAvailable:boolean;attachmentLayout:'gallery'|'cover'})|null,
  files:[] as DraftFile[],labels:[] as string[],recognized:[] as {key:string;value:string;label:string}[],
  loading:false,error:'',retry:false,working:false,reminderForm:false,reminderMounted:false,offlineCopy:false,pendingAction:'',
  textRows:[] as RecognitionRow[],textBusy:false,textError:false,textOpen:'',preparingPhoto:''};

Page({
  data:{...empty,id:'',authenticated:false},
  onLoad(query:{id?:string}){this.setData({id:query.id||''});},
  onShow(){view.show(this,({profile},visible)=>{
    const authenticated=Boolean(profile||offlineLibrary());
    imageMenus.delete(this);
    this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);this.setData({...empty,authenticated});
    if(visible&&authenticated)void this.refresh();
  });},
  onHide(){view.hide(this);imageMenus.delete(this);this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);this.setData(empty);},
  onUnload(){view.unload(this);imageMenus.delete(this);this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);},
  async onPullDownRefresh(){
    try{if(!this.data.loading&&!this.data.working&&!this.data.reminderMounted)await this.refresh();}
    finally{wx.stopPullDownRefresh();}
  },
  async refresh(){
    const {profile,revision}=sessionView(), scope=offlineScope();
    const id=this.data.id;
    if((!profile&&!offlineLibrary(scope))||!view.visible(this))return;
    this.stopReminderCheck();
    this.stopTextCheck();
    const live=view.latest(this);
    this.setData({loading:true,error:'',retry:false,textRows:[],textBusy:false,textError:false,textOpen:''});
    const local=()=>{
      const item=cachedDetail(id,scope);
      if(item)this.showRecord(item,revision,live,true);
      else {
        details.delete(this);
        this.setData({record:null,offlineCopy:true,error:'未下载这条记录，请联网查看',retry:true});
      }
    };
    try{
      if(!profile||isKnownOffline()){local();return;}
      const item=await readRecord(revision,id);
      if(live())this.showRecord(item,revision,live);
    }catch(error){if(live()){
      if(isReadingUnavailable(error)&&cachedDetail(id,scope)){local();return;}
      if(error instanceof ApiError&&(error.status===404||error.status===403))forgetDetail(scope,id);
      details.delete(this);
      this.setData({record:null,reminderForm:false,error:error instanceof Error?error.message:'详情暂不可用',retry:!(error instanceof ApiError&&error.status===404)});
    }}finally{if(live()){this.setData({loading:false});this.startReminderCheck();}}
  },
  showRecord(item:TextDetail,revision:number,live:()=>boolean,offlineCopy=false){
    if(!offlineCopy)rememberDetail(revision,item);
    const action=pendingChange(item.id)?.action;
    this.setData({offlineCopy,pendingAction:action==='edit'?'编辑待同步':action==='trash'?'移入回收站待同步':''});
    details.set(this,item);
    if(item.status!==0&&this.data.reminderForm)this.setData({reminderForm:false});
    // 图片保持原顺序并排展示，语音放在图片之后，不打断图片行。
    const files=storedFiles(item.attachments)
      .sort((a,b)=>Number(a.kind==='voice')-Number(b.kind==='voice'))
      .map(f=>({...f,local:this.data.files.find(old=>old.id===f.id)?.local||''}));
    const attachmentLayout=files.filter(f=>f.kind==='image').length===1?'cover':'gallery';
    const zone = sessionView().profile?.zoneId ?? offlineLibrary()?.zone;
    this.setData({record:{...item,displayZone:zone||'',icon:TYPES[item.contentType].icon,timestamp:friendlyTime(item.createdAt,undefined,zone),
      statusLabel:STATUS[item.status],attachmentLayout,reminderLabel:item.remindAt?friendlyTime(item.remindAt,undefined,zone):'',
      wechatLabel:noticeLabel(item,item.wechatReminderStatus),
      wechatAvailable:Boolean(item.wechatReminderTemplateId)&&typeof wx.requestSubscribeMessage==='function'},files,
      recognized:Object.entries(item.recognized).filter(([k,v])=>label[k]&&v).map(([key,value])=>({key,value,label:label[key]}))});
    const tags=offlineLibrary()?.tags ?? [];
    this.setData({labels:tags.filter(t=>item.tagIds.includes(t.id)).map(t=>t.name)});
    if(!offlineCopy){
      this.watchText(item.id,revision,files);
      if(item.tagIds.length)void listTags(revision).then(tags=>{
        if(live())this.setData({labels:tags.filter(t=>item.tagIds.includes(t.id)).map(t=>t.name)});
      }).catch(()=>{});
    }
    loadFilePreviews(revision,files,(id,local)=>{if(live())this.setData({files:this.data.files.map(f=>f.id===id?{...f,local}:f)});},offlineCopy);
  },
  // OCR/转写轮询与提醒的读写互不抢占；隐藏页面、附件变动或切换账号后丢弃旧响应。
  stopTextCheck(){
    const watch=recognitionWatches.get(this);
    if(watch?.timer!==undefined)clearTimeout(watch.timer);
    recognitionWatches.delete(this);
  },
  watchText(id:string,revision:number,files:DraftFile[]){
    const signature=files.map(f=>f.id).join(',');
    const previous=recognitionWatches.get(this);
    if(previous?.id===id&&previous.revision===revision&&previous.signature===signature)return;
    this.stopTextCheck();this.setData({textRows:[],textBusy:false,textError:false,textOpen:''});
    if(!files.length)return;
    recognitionWatches.set(this,{id,revision,signature,busy:false,polls:0,items:[]});
    void this.checkText();
  },
  async checkText(attachmentId?:string){
    const watch=recognitionWatches.get(this);
    if(!watch||watch.busy||!view.visible(this))return;
    const live=()=>recognitionWatches.get(this)===watch&&view.visible(this)&&sessionView().revision===watch.revision;
    if(!live())return;
    if(watch.timer!==undefined){clearTimeout(watch.timer);watch.timer=undefined;}
    watch.busy=true;
    this.setData({textBusy:true,textError:false});
    let poll=false;
    try{
      if(attachmentId){
        const result=await startRecognition(watch.revision,watch.id,attachmentId);
        if(!live())return;
        watch.polls=0;
        watch.items=watch.items.map(item=>item.attachmentId===attachmentId?result:item);
      }else{
        const result=await listRecognitions(watch.revision,watch.id);
        if(!live())return;
        watch.items=result;
      }
      let imageNumber=0;
      const totalImages=this.data.files.filter(f=>f.kind==='image').length;
      const textRows:RecognitionRow[]=[];
      for(const file of this.data.files){
        if(file.kind==='image')imageNumber++;
        const item=watch.items.find(entry=>entry.attachmentId===file.id&&entry.kind===file.kind);
        if(!item)continue;
        const restart=item.status==='FAILED'||item.status==='EMPTY';
        const action=item.available?(restart?'重试':item.status==='NONE'?(item.kind==='image'?'提取文字':'转写'):''):'';
        textRows.push({...item,name:item.kind==='voice'?'录音':totalImages>1?`图片 ${imageNumber}`:'图片',action,
          stateLabel:item.status!=='READY'&&!item.available?'未配置':textState[item.status]});
      }
      this.setData({textRows,textOpen:textRows.some(row=>row.attachmentId===this.data.textOpen&&row.text)?this.data.textOpen:''});
      poll=textRows.some(row=>row.available&&(row.status==='PENDING'||row.status==='RUNNING'));
    }catch(error){if(live()){this.setData({textError:true});if(attachmentId)showError(error);}}
    finally{
      if(live()){
        watch.busy=false;this.setData({textBusy:false});
        if(poll){
          // 短任务尽快显示结果，长录音继续退避，避免一直高频查状态。
          const check=watch.polls++;
          watch.timer=setTimeout(()=>{if(live())void this.checkText();},check<3?750:check<7?1_500:3_000);
        }
      }
    }
  },
  reloadText(){return this.checkText();},
  requestText(event:MiniEvent){
    const row=this.data.textRows.find(r=>r.attachmentId===event.currentTarget.dataset.id);
    if(row?.action&&!this.data.loading&&!this.data.working)return this.checkText(row.attachmentId);
  },
  toggleText(event:MiniEvent){
    const row=this.data.textRows.find(r=>r.attachmentId===event.currentTarget.dataset.id);
    if(row?.text)this.setData({textOpen:this.data.textOpen===row.attachmentId?'':row.attachmentId});
  },
  copyTextResult(event:MiniEvent){
    const row=this.data.textRows.find(r=>r.attachmentId===event.currentTarget.dataset.id);
    if(view.visible(this)&&row?.text)copyText(row.text);
  },
  stopReminderCheck(){
    const watch=reminderChecks.get(this);
    if(watch?.timer!==undefined)clearTimeout(watch.timer);
    reminderChecks.delete(this);
  },
  startReminderCheck(){
    this.stopReminderCheck();
    const item=details.get(this),{profile,revision}=sessionView();
    if(!profile||!view.visible(this)||this.data.loading||this.data.working||this.data.reminderMounted||
      item?.status!==0||!item.remindAt||!isWaiting(item.wechatReminderStatus))return;
    const now=Date.now();
    // 未来任务到点才读；已开始发送的任务从当前读取时间起提供短暂的状态刷新。
    const startsAt=item.wechatReminderStatus==='SENDING'?now:Date.parse(item.reminderFirstAt ?? item.remindAt);
    const deadline=startsAt+REMINDER_CHECK_WINDOW;
    const watch:{timer?:TimerId}={};
    reminderChecks.set(this,watch);
    const current=()=>sessionView().revision===revision&&view.visible(this)&&reminderChecks.get(this)===watch;
    const schedule=(delay:number)=>{
      if(Date.now()+delay>deadline){this.stopReminderCheck();return;}
      watch.timer=setTimeout(()=>void check(),Math.min(delay,MAX_TIMER_DELAY));
    };
    const check=async()=>{
      if(!current())return;
      const clock=Date.now();
      if(clock>=deadline){this.stopReminderCheck();return;}
      if(clock<startsAt){schedule(startsAt-clock);return;}
      try{
        const latest=await readRecord(revision,item.id);
        if(!current())return;
        if(latest.version!==item.version||latest.remindAt!==item.remindAt||latest.wechatReminderTemplateId!==item.wechatReminderTemplateId){
          this.showRecord(latest,revision,view.latest(this));this.startReminderCheck();return;
        }
        const status=latest.wechatReminderStatus,record=this.data.record;
        const reminderLabel=latest.remindAt?friendlyTime(latest.remindAt,undefined,sessionView().profile?.zoneId):'';
        if(record&&(item.wechatReminderStatus!==status||record.reminderLabel!==reminderLabel)){
          // 投递状态变化不增加记录版本；只更新提醒显示，不重读标签或附件。
          item.wechatReminderStatus=status;
          this.setData({record:{...record,reminderLabel,wechatReminderStatus:status,wechatLabel:noticeLabel(latest,status)}});
        }
        if(!isWaiting(status)){this.stopReminderCheck();return;}
      }catch(error){
        if(!current())return;
        if(error instanceof ApiError&&(error.status===404||error.status===403)){void this.refresh();return;}
        // 暂时读不到后端时保留最近一次确认的状态，不弹错也不触发重新发送。
      }
      schedule(REMINDER_CHECK_INTERVAL);
    };
    schedule(Math.max(REMINDER_CHECK_INTERVAL,startsAt-now));
  },
  login(){return goLogin(this);},
  copyEntry(){ const item=details.get(this);if(item&&offlineScope())copyText(item.content||item.note); },
  share(){
    const item=details.get(this);if(!item||!offlineScope())return;
    try{shareRecordText(item.content,item.note);}catch(error){if(view.visible(this))showError(error);}
  },
  edit(){if(details.has(this)&&!this.data.loading&&!this.data.working&&!pendingChange(this.data.id))editor(this.data.id);},
  async openMedia(event:MiniEvent<{id:string}>){
    const file=this.data.files.find(f=>f.id===event.detail.id),{revision}=sessionView();if(!file||imageMenus.has(this))return;
    const visible=()=>view.visible(this)&&sessionView().revision===revision&&this.data.files.some(f=>f.id===file.id);
    try{
      if(file.kind==='image')await openImage(file,visible,this.data.offlineCopy||isKnownOffline(),true);
      else if(file.remote){const local=await readMedia(revision,file.remote,this.data.offlineCopy||isKnownOffline());if(visible())this.setData({files:this.data.files.map(f=>f.id===file.id?{...f,local}:f)});}
    }catch(error){if(visible())showError(error);}
  },
  async openPhotoMenu(event:MiniEvent<{id:string}>){
    const file=this.data.files.find(f=>f.id===event.detail.id);
    const {revision}=sessionView(), recordId=details.get(this)?.id;
    if(!offlineScope()||!recordId||file?.kind!=='image'||!file.local||!file.remote||imageMenus.has(this)||!view.visible(this))return;
    const ticket={}, path=file.remote;
    const live=()=>imageMenus.get(this)===ticket&&view.visible(this)&&sessionView().revision===revision
      &&details.get(this)?.id===recordId&&this.data.files.some(f=>f.id===file.id&&f.remote===path);
    imageMenus.set(this,ticket);this.setData({preparingPhoto:file.id});
    try {
      // 长按只准备原图并打开菜单，不保存缩略图，也不直接写入相册。
      const local=await readMedia(revision,path,this.data.offlineCopy||isKnownOffline());
      if(!live())return;
      this.setData({preparingPhoto:''});
      await showImageMenu(local,live);
    } catch(error){if(live())showError(error);}
    finally {
      if(imageMenus.get(this)===ticket){
        imageMenus.delete(this);
        if(this.data.preparingPhoto)this.setData({preparingPhoto:''});
      }
    }
  },
  async recognizedAction(event:MiniEvent){
    const key=String(event.currentTarget.dataset.key);
    const value=details.get(this)?.recognized[key];if(!value)return;
    const phoneNumber=key==='phone'?value.replace(/[ ()-]/g,''):'';
    if(/^\+?[0-9]{7,15}$/.test(phoneNumber)) {
      const choice=await pick(['复制号码','拨打电话']);
      if(!view.visible(this)||details.get(this)?.recognized[key]!==value)return;
      if(choice===1)wx.makePhoneCall({phoneNumber});else if(choice===0)copyText(value);
    }else copyText(value);
  },
  async mutation(action:'status'|'favorite'|'reminder',body?:object,subscribeAt?:string){
    if(this.data.offlineCopy||isKnownOffline()||pendingChange(this.data.id)){notify('此操作需联网，且没有待同步修改');return;}
    const item=details.get(this),{profile,revision}=sessionView();if(!item||!profile||this.data.loading||this.data.working)return;
    this.stopReminderCheck();
    const live=view.latest(this);this.setData({working:true});
    try{
      const templateId=action==='reminder'&&subscribeAt?item.wechatReminderTemplateId:undefined;
      if(templateId&&subscribeAt){
        const draft=consentDraft.get(this);
        // 同一版草稿保存遇到网络错误，可以用刚才的同意结果重试，不连弹授权。
        const cached=draft?.item===item&&draft.at===subscribeAt&&draft.templateId===templateId;
        if(cached||await requestReminderSubscription(templateId)){
          if(!live())return;
          consentDraft.set(this,{item,at:subscribeAt,templateId});
          body={...body,wechatTemplateId:templateId};
        }
      }
      if(!live())return;
      const result=await changeRecord(revision,item.id,item.version,action,body);
      if(live()){
        consentDraft.delete(this);
        this.setData({reminderForm:false});this.showRecord(result,revision,live);
        if(action==='reminder'&&body)notify(result.wechatReminderStatus==='PENDING'?'已设置微信提醒':'已保存站内提醒',true);
      }
    }catch(error){if(live()){showError(error);if(error instanceof ApiError&&error.code===40901){this.setData({working:false});void this.refresh();}}}
    finally{if(live()){this.setData({working:false});this.startReminderCheck();}}
  },
  favorite(){const item=details.get(this);if(item)void this.mutation('favorite',{favorite:!item.favorite});},
  openReminder(){
    if(!this.data.offlineCopy&&!isKnownOffline()&&details.get(this)?.status===0&&!this.data.loading&&!this.data.working&&!this.data.reminderMounted){
      this.stopReminderCheck();
      this.setData({reminderForm:true,reminderMounted:true});
    }
  },
  closeReminder(){if(!this.data.working)this.setData({reminderForm:false});},
  finishReminderClose(){
    // 等弹层退场再卸载表单，下一次打开重新读取已保存值。
    consentDraft.delete(this);this.setData({reminderForm:false,reminderMounted:false});this.startReminderCheck();
  },
  saveReminder(event:MiniEvent<{at:string;wechat?:boolean;repeat?:string}>){
    if(this.data.reminderForm&&details.get(this)?.status===0){
      const {at,wechat}=event.detail;
      if(!wechat)consentDraft.delete(this);
      const repeat=reminderRepeatOf(event.detail.repeat);
      return this.mutation('reminder',{remindAt:at,...(repeat&&repeat!=='once'?{repeat}:{})},wechat?at:undefined);
    }
  },
  async clearReminder(){
    const item=details.get(this);
    if(!item?.remindAt||!this.data.reminderForm||this.data.working)return;
    const confirmed=await ask('移除提醒','这条收纳仍会保留。','移除');
    if(confirmed&&view.visible(this)&&details.get(this)===item&&this.data.reminderForm)
      await this.mutation('reminder');
  },
  async menu(){
    const item=details.get(this);
    if(!item||this.data.loading||this.data.working||pendingChange(item.id))return;
    const offline=this.data.offlineCopy||isKnownOffline()||!sessionView().profile;
    const options=offline?['移入回收站']:item.status===0?['标为完成','归档','移入回收站']:
      item.status===1?['恢复待处理','归档','移入回收站']:['取消归档','移入回收站'];
    const index=await pick(options);if(index===undefined||!view.visible(this)||details.get(this)!==item)return;
    if(index!==options.length-1){void this.mutation('status',{status:index===1?2:item.status===0?1:0});return;}
    const message=offline?'先在本机隐藏，联网后移入回收站。同步前可撤销。':'可在 30 天内恢复。';
    if(!await ask('移入回收站',message,'移入')||!view.visible(this)||details.get(this)!==item||this.data.loading||this.data.working)return;
    const {revision,profile}=sessionView(), scope=offlineScope(), live=view.latest(this);
    if(!scope)return;
    this.stopReminderCheck();this.setData({working:true});
    try{
      let queued=offline||!profile||isKnownOffline();
      if(!queued){
        try { await trashRecord(revision,item.id,item.version); }
        catch(error){ if(!live()||!isReadingUnavailable(error))throw error;queued=true; }
      }
      if(queued)await queueRecordTrash(scope,item);
      else forgetDetail(scope,item.id);
      if(live()){notify(queued?'已记录移除，待同步':'已移入回收站',true);backToInbox();}
    }catch(error){if(live())showError(error);}
    finally{if(live()){this.setData({working:false});this.startReminderCheck();}}
  },
});
