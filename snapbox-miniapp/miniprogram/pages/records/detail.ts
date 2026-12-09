import { ApiError } from '../../api/http';
import { listRecognitions, startRecognition } from '../../api/recognition';
import type { Recognition, TextStatus } from '../../api/recognition';
import { changeRecord, listTags, readRecord, trashRecord } from '../../api/records';
import type { TextDetail, WechatReminderStatus } from '../../api/records';
import { friendlyTime, STATUS, TYPES } from '../../model/record';
import { ask, copyText, notify, pick, showError } from '../../platform/actions';
import { backToInbox, editor, goLogin } from '../../platform/routes';
import { requestReminderSubscription } from '../../platform/reminder-subscription';
import { shareRecordText } from '../../platform/share';
import { loadFilePreviews, openImage, readMedia, storedFiles } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';

const view=new PageView();
const details=new WeakMap<object,TextDetail>();
const consentDraft=new WeakMap<object,{item:TextDetail;at:string;templateId:string}>();
const reminderChecks=new WeakMap<object,{timer?:TimerId}>();
interface RecognitionWatch {id:string;revision:number;signature:string;busy:boolean;timer?:TimerId;items:Recognition[]}
const recognitionWatches=new WeakMap<object,RecognitionWatch>();
const textState: Record<TextStatus,string> = {NONE:'',PENDING:'等待处理',RUNNING:'处理中',READY:'',EMPTY:'未识别出文字',FAILED:'识别失败'};
interface RecognitionRow extends Recognition {name:string;stateLabel:string;action:string}
const REMINDER_CHECK_INTERVAL=6_000;
const REMINDER_CHECK_WINDOW=3*60_000;
const MAX_TIMER_DELAY=2_147_483_647;
const deliveryLabel:Record<WechatReminderStatus,string>={PENDING:'微信待发送',SENDING:'微信发送中',SENT:'微信已受理',
  FAILED:'微信发送失败',EXPIRED:'微信投递已过期',UNKNOWN:'微信结果未确认'};
const isWaiting=(status?:WechatReminderStatus)=>status==='PENDING'||status==='SENDING';
const label:Record<string,string>={url:'链接',phone:'电话',address:'地址',date:'日期',amount:'金额'};
const empty={record:null as (TextDetail&{icon:string;timestamp:string;statusLabel:string;reminderLabel:string;wechatLabel:string;wechatAvailable:boolean;attachmentLayout:'gallery'|'cover'})|null,
  files:[] as DraftFile[],labels:[] as string[],recognized:[] as {key:string;value:string;label:string}[],
  loading:false,error:'',retry:false,working:false,reminderForm:false,reminderMounted:false,
  textRows:[] as RecognitionRow[],textBusy:false,textError:false,textOpen:''};

Page({
  data:{...empty,id:'',authenticated:false},
  onLoad(query:{id?:string}){this.setData({id:query.id||''});},
  onShow(){view.show(this,({profile},visible)=>{
    this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);this.setData({...empty,authenticated:Boolean(profile)});
    if(visible&&profile)void this.refresh();
  });},
  onHide(){view.hide(this);this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);this.setData(empty);},
  onUnload(){view.unload(this);this.stopReminderCheck();this.stopTextCheck();details.delete(this);consentDraft.delete(this);},
  async onPullDownRefresh(){
    try{if(!this.data.loading&&!this.data.working&&!this.data.reminderMounted)await this.refresh();}
    finally{wx.stopPullDownRefresh();}
  },
  async refresh(){
    const {profile,revision}=sessionView();if(!profile||!view.visible(this))return;
    this.stopReminderCheck();
    this.stopTextCheck();
    const live=view.latest(this);
    this.setData({loading:true,error:'',retry:false,textRows:[],textBusy:false,textError:false,textOpen:''});
    try{
      const item=await readRecord(revision,this.data.id);
      if(live())this.showRecord(item,revision,live);
    }catch(error){if(live()){
      details.delete(this);
      this.setData({record:null,reminderForm:false,error:error instanceof Error?error.message:'详情暂不可用',retry:!(error instanceof ApiError&&error.status===404)});
    }}finally{if(live()){this.setData({loading:false});this.startReminderCheck();}}
  },
  showRecord(item:TextDetail,revision:number,live:()=>boolean){
    details.set(this,item);
    if(item.status!==0&&this.data.reminderForm)this.setData({reminderForm:false});
    // 图片保持原顺序并排展示，语音放在图片之后，不打断图片行。
    const files=storedFiles(item.attachments)
      .sort((a,b)=>Number(a.kind==='voice')-Number(b.kind==='voice'))
      .map(f=>({...f,local:this.data.files.find(old=>old.id===f.id)?.local||''}));
    const attachmentLayout=files.filter(f=>f.kind==='image').length===1?'cover':'gallery';
    this.setData({record:{...item,icon:TYPES[item.contentType].icon,timestamp:friendlyTime(item.createdAt),
      statusLabel:STATUS[item.status],attachmentLayout,reminderLabel:item.remindAt?friendlyTime(item.remindAt):'',
      wechatLabel:item.remindAt&&item.wechatReminderStatus?deliveryLabel[item.wechatReminderStatus]:'',
      wechatAvailable:Boolean(item.wechatReminderTemplateId)&&typeof wx.requestSubscribeMessage==='function'},files,
      recognized:Object.entries(item.recognized).filter(([k,v])=>label[k]&&v).map(([key,value])=>({key,value,label:label[key]}))});
    this.watchText(item.id,revision,files);
    if(item.tagIds.length)void listTags(revision).then(tags=>{
      if(live())this.setData({labels:tags.filter(t=>item.tagIds.includes(t.id)).map(t=>t.name)});
    }).catch(()=>{});else this.setData({labels:[]});
    loadFilePreviews(revision,files,(id,local)=>{if(live())this.setData({files:this.data.files.map(f=>f.id===id?{...f,local}:f)});});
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
    recognitionWatches.set(this,{id,revision,signature,busy:false,items:[]});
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
        if(poll)watch.timer=setTimeout(()=>{if(live())void this.checkText();},3_000);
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
    const startsAt=item.wechatReminderStatus==='SENDING'?now:Date.parse(item.remindAt);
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
        const reminderLabel=latest.remindAt?friendlyTime(latest.remindAt):'';
        if(record&&(item.wechatReminderStatus!==status||record.reminderLabel!==reminderLabel)){
          // 投递状态变化不增加记录版本；只更新提醒显示，不重读标签或附件。
          item.wechatReminderStatus=status;
          this.setData({record:{...record,reminderLabel,wechatReminderStatus:status,wechatLabel:status?deliveryLabel[status]:''}});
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
  login(){goLogin();},
  copyEntry(){ const item=details.get(this);if(item&&sessionView().profile)copyText(item.content||item.note); },
  share(){
    const item=details.get(this);if(!item||!sessionView().profile)return;
    try{shareRecordText(item.content,item.note);}catch(error){if(view.visible(this))showError(error);}
  },
  edit(){if(details.has(this)&&!this.data.loading&&!this.data.working)editor(this.data.id);},
  async openMedia(event:MiniEvent<{id:string}>){
    const file=this.data.files.find(f=>f.id===event.detail.id),{revision}=sessionView();if(!file)return;
    const visible=()=>view.visible(this)&&sessionView().revision===revision&&this.data.files.some(f=>f.id===file.id);
    try{
      if(file.kind==='image')await openImage(file,visible);
      else if(file.remote){const local=await readMedia(revision,file.remote);if(visible())this.setData({files:this.data.files.map(f=>f.id===file.id?{...f,local}:f)});}
    }catch(error){if(visible())showError(error);}
  },
  async recognizedAction(event:MiniEvent){
    const key=String(event.currentTarget.dataset.key);
    const value=details.get(this)?.recognized[key];if(!value)return;
    if(key==='phone'&&/^[0-9 -]{7,18}$/.test(value)) {
      const choice=await pick(['复制号码','拨打电话']);
      if(!view.visible(this)||details.get(this)?.recognized[key]!==value)return;
      if(choice===1)wx.makePhoneCall({phoneNumber:value.replace(/[^0-9]/g,'')});else if(choice===0)copyText(value);
    }else copyText(value);
  },
  async mutation(action:'status'|'favorite'|'reminder',body?:object,subscribeAt?:string){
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
    if(details.get(this)?.status===0&&!this.data.loading&&!this.data.working&&!this.data.reminderMounted){
      this.stopReminderCheck();
      this.setData({reminderForm:true,reminderMounted:true});
    }
  },
  closeReminder(){if(!this.data.working)this.setData({reminderForm:false});},
  finishReminderClose(){
    // 等弹层退场再卸载表单，下一次打开重新读取已保存值。
    consentDraft.delete(this);this.setData({reminderForm:false,reminderMounted:false});this.startReminderCheck();
  },
  saveReminder(event:MiniEvent<{at:string;wechat?:boolean}>){
    if(this.data.reminderForm&&details.get(this)?.status===0){
      const {at,wechat}=event.detail;
      if(!wechat)consentDraft.delete(this);
      return this.mutation('reminder',{remindAt:at},wechat?at:undefined);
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
    const item=details.get(this);if(!item||this.data.loading||this.data.working)return;
    const options=item.status===0?['标为完成','归档','移入回收站']:item.status===1?['恢复待处理','归档','移入回收站']:['取消归档','移入回收站'];
    const index=await pick(options);if(index===undefined||!view.visible(this)||details.get(this)!==item)return;
    if(index!==options.length-1){void this.mutation('status',{status:index===1?2:item.status===0?1:0});return;}
    if(!await ask('移入回收站','可在 30 天内恢复。','移入')||details.get(this)!==item||this.data.loading||this.data.working)return;
    const {revision}=sessionView(),live=view.latest(this);
    this.stopReminderCheck();this.setData({working:true});
    try{await trashRecord(revision,item.id,item.version);if(live()){notify('已移入回收站',true);backToInbox();}}
    catch(error){if(live())showError(error);}
    finally{if(live()){this.setData({working:false});this.startReminderCheck();}}
  },
});
