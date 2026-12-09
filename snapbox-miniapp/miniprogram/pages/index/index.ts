import { listRecords } from '../../api/records';
import { presentSummary } from '../../model/presentation';
import type { Summary } from '../../model/presentation';
import { ask, choosePhotos, clipboardText, notify, showError } from '../../platform/actions';
import { detail, goLogin, openInbox } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import type { RecoveryState } from '../../state/session';
import { sessionView } from '../../state/session';
import { MAX_TEXT, resetTextSave, sameTextSave, textSaveFor } from '../../state/text-save';

import { mediaDraft, openImage, resetMediaDraft } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { discardVoice, startVoice, stopVoice } from '../../platform/voice';
import type { VoiceState } from '../../platform/voice';

const view = new PageView();
const accounts = new WeakMap<object, { revision: number; authenticated: boolean }>();
const emptyDraft = { text: '', source: 0 as 0 | 1, busy: false, retry: false, files: [] as DraftFile[],
  voiceState: 'idle' as VoiceState, selecting: false };
const initial = { ...emptyDraft, authenticated: false, recovery: 'idle' as RecoveryState, recent: [] as Summary[], loadFailed: false };

Page({
  data: initial,
  onShow() {
    view.show(this, (account, visible) => {
      const previous = accounts.get(this);
      const authenticated = Boolean(account.profile);
      const changed = previous?.revision !== account.revision;
      // 仅把本页新写的游客草稿带过这一次登录；退出、过期或换号仍清空私人草稿。
      const keepGuestDraft = previous && !previous.authenticated && authenticated && previous.revision + 1 === account.revision;
      accounts.set(this, { revision: account.revision, authenticated });
      if (changed) {
        resetTextSave(this);
        if (!keepGuestDraft) resetMediaDraft(this);
      }
      this.setData({ authenticated, recovery: account.recovery, recent: [], loadFailed: false, ...(changed && !keepGuestDraft ? emptyDraft : {}) });
      if (visible && account.profile) void this.refresh();
    });
  },
  onHide() { view.hide(this); discardVoice(); this.setData({ recent: [], loadFailed: false, voiceState:'idle' }); },
  onUnload() { view.unload(this); discardVoice(); resetMediaDraft(this); resetTextSave(this); },
  async refresh() {
    const account = sessionView();
    if (!account.profile || !view.visible(this)) return;
    const isLatest = view.latest(this);
    this.setData({ loadFailed: false });
    try {
      const result = await listRecords(account.revision, 5);
      if (isLatest()) this.setData({ recent: result.items.map(presentSummary) });
    } catch { if (isLatest()) this.setData({ loadFailed: true }); }
  },
  onText(event: MiniInput) {
    if (!this.data.busy && !this.data.retry) this.setData({ text: event.detail.value });
  },
  async paste() {
    if (this.data.busy || this.data.retry) return;
    const account = sessionView();
    try {
      const value = await clipboardText();
      if (!view.visible(this) || account.revision !== sessionView().revision || this.data.busy || this.data.retry) return;
      if (!value.trim()) { notify('剪贴板没有内容'); return; }
      const text = this.data.text ? `${this.data.text}\n${value}` : value;
      if (Array.from(text).length > MAX_TEXT) { notify('内容最多 10000 字'); return; }
      this.setData({ text, source: 1 });
    } catch (error) { if (view.visible(this) && account.revision === sessionView().revision) showError(error); }
  },
  async save() {
    const account = sessionView();
    if (!account.profile || this.data.busy || this.data.selecting || this.data.voiceState!=='idle'
      || (!this.data.text.trim() && !this.data.files.length)) return;
    const attempt = textSaveFor(this);
    this.setData({ busy: true });
    try {
      const attachmentIds=await mediaDraft(this).prepare(account.revision,this.data.files,(id,state)=>{
        if(sameTextSave(this,attempt)) this.setData({files:this.data.files.map(f=>f.id===id?{...f,state}:f)});
      });
      if (!sameTextSave(this, attempt)) return;
      await attempt.submit(account.revision,{content:this.data.text,sourceType:attachmentIds.length?2:this.data.source,attachmentIds});
      if (!sameTextSave(this, attempt)) return;
      resetMediaDraft(this);
      this.setData(emptyDraft);
      if (view.visible(this)) { notify('已收纳', true); void this.refresh(); }
    } catch (error) {
      if (sameTextSave(this, attempt)) {
        this.setData({ retry: attempt.canRetry() });
        if (view.visible(this)) showError(error);
      }
    } finally { if (sameTextSave(this, attempt)) this.setData({ busy: false }); }
  },
  async abandonRetry() {
    const attempt = textSaveFor(this);
    if (!this.data.retry || this.data.busy) return;
    if (!await ask('放弃重试', '上次保存可能已成功。请先到收纳列表核对，再开始新的保存。', '放弃重试')) return;
    if (!sameTextSave(this, attempt) || this.data.busy) return;
    attempt.abandon();
    this.setData({ retry: false });
  },
  async captureImage() {
    if(this.data.busy||this.data.retry||this.data.selecting||this.data.voiceState!=='idle') return;
    const {revision}=sessionView();
    this.setData({selecting:true});
    try {
      const photos=await choosePhotos(9-this.data.files.filter(f=>f.kind==='image').length);
      if(revision!==sessionView().revision) return;
      this.setData({files:[...this.data.files,...photos.map(f=>({id:f.id,kind:'image' as const,local:f.path,durationMs:0}))]});
    } catch(error) { if(view.visible(this)) showError(error); }
    finally { if(revision===sessionView().revision)this.setData({selecting:false}); }
  },
  async captureVoice() {
    if(this.data.busy||this.data.retry||this.data.selecting) return;
    if(this.data.voiceState==='recording') {stopVoice();return;}
    if(this.data.voiceState!=='idle') return;
    if(this.data.files.some(f=>f.kind==='voice')) {notify('移除原语音后可重新录制');return;}
    const {revision}=sessionView();
    await startVoice((voiceState,clip)=>{
      if(revision!==sessionView().revision) return;
      this.setData({voiceState,...(clip?{files:[...this.data.files,{id:clip.id,kind:'voice',local:clip.path,durationMs:clip.durationMs}]}:{})});
    });
  },
  async openMedia(event:MiniEvent<{id:string}>) {
    const file=this.data.files.find(f=>f.id===event.detail.id);
    if(!file||file.kind!=='image')return;
    try {await openImage(file,()=>view.visible(this));} catch(error){if(view.visible(this))showError(error);}
  },
  removeMedia(event:MiniEvent<{id:string}>) {
    if(this.data.busy||this.data.retry)return;
    mediaDraft(this).remove(sessionView().revision,event.detail.id);
    this.setData({files:this.data.files.filter(f=>f.id!==event.detail.id)});
  },
  login() { goLogin(); },
  open(event: MiniEvent<{ id: string }>) { if (sessionView().profile) detail(event.detail.id); },
  seeAll() { openInbox(); },
});
