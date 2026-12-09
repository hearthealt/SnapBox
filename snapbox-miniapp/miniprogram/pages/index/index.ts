import { listRecords } from '../../api/records';
import { presentSummary } from '../../model/presentation';
import type { Summary } from '../../model/presentation';
import { ask, choosePhotos, clipboardText, notify, showError } from '../../platform/actions';
import { detail, goLogin, openInbox } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { observeOutbox } from '../../state/outbox';
import { saveNew } from '../../state/save-new';
import type { RecoveryState } from '../../state/session';
import { offlineScope, sessionView } from '../../state/session';
import { MAX_TEXT, resetTextSave, sameTextSave, textSaveFor } from '../../state/text-save';

import { mediaDraft, openImage, resetMediaDraft } from '../../state/media-draft';
import type { DraftFile } from '../../state/media-draft';
import { cancelVoice, discardVoice, prepareVoice, startVoice, stopVoice } from '../../platform/voice';
import type { VoiceState } from '../../platform/voice';

const view = new PageView();
const accounts = new WeakMap<object, { revision: number; owner?: string; verified: boolean }>();
const outboxWatches = new WeakMap<object, () => void>();
const emptyDraft = { text: '', hasText: false, focused: false, source: 0 as 0 | 1, busy: false, retry: false, files: [] as DraftFile[],
  voiceState: 'idle' as VoiceState, selecting: false };
const initial = { ...emptyDraft, authenticated: false, canSaveLocally: false, recovery: 'idle' as RecoveryState, recent: [] as Summary[], loadFailed: false };

Page({
  data: initial,
  onShow() {
    prepareVoice();
    view.show(this, (account, visible) => {
      const previous = accounts.get(this);
      const authenticated = Boolean(account.profile);
      const owner = offlineScope()?.userId;
      const changed = previous?.revision !== account.revision || previous?.owner !== owner;
      // 恢复同一账号时保留离线输入；旧账号的草稿不会转给另一个账号。
      const keep = previous && !previous.verified && authenticated && previous.revision + 1 === account.revision
        && (!previous.owner || previous.owner === owner);
      accounts.set(this, { revision: account.revision, owner, verified: authenticated });
      if (changed && !keep) { resetTextSave(this); resetMediaDraft(this); discardVoice(this); }
      this.setData({ authenticated, canSaveLocally: Boolean(owner), recovery: account.recovery, loadFailed: false,
        ...(changed || !authenticated ? { recent: [] } : {}),
        ...(changed && !keep ? emptyDraft : {}) });
      if (visible && account.profile) void this.refresh();
    });
    outboxWatches.get(this)?.();
    outboxWatches.set(this, observeOutbox(synced => { if (synced && view.visible(this)) void this.refresh(); }));
  },
  onHide() { view.hide(this); discardVoice(this); this.setData({ focused: false, loadFailed: false, voiceState: 'idle' }); },
  onUnload() {
    view.unload(this); discardVoice(this); resetMediaDraft(this); resetTextSave(this); accounts.delete(this);
    outboxWatches.get(this)?.(); outboxWatches.delete(this);
  },
  async refresh() {
    const account = sessionView();
    if (!account.profile || !view.visible(this)) return;
    const isLatest = view.latest(this);
    this.setData({ loadFailed: false });
    try {
      const result = await listRecords(account.revision, 5);
      if (isLatest()) this.setData({ recent: result.items.map(row => presentSummary(row, sessionView().profile?.zoneId)) });
    } catch { if (isLatest()) this.setData({ loadFailed: true }); }
  },
  async onPullDownRefresh() {
    try { await this.refresh(); } finally { wx.stopPullDownRefresh(); }
  },
  onText(event: MiniInput) {
    if (this.data.busy || this.data.retry || this.data.voiceState !== 'idle') return;
    const text = event.detail.value;
    this.setData({ text, hasText: Boolean(text.trim()) });
  },
  onTextFocus() { this.setData({ focused: true }); },
  onTextBlur() { this.setData({ focused: false }); },
  async paste() {
    if (this.data.busy || this.data.retry || this.data.selecting || this.data.voiceState !== 'idle') return;
    const account = sessionView();
    try {
      const value = await clipboardText();
      if (!view.visible(this) || account.revision !== sessionView().revision || this.data.busy || this.data.retry
        || this.data.selecting || this.data.voiceState !== 'idle') return;
      if (!value.trim()) { notify('剪贴板没有内容'); return; }
      const text = this.data.text ? `${this.data.text}\n${value}` : value;
      if (Array.from(text).length > MAX_TEXT) { notify('内容最多 10000 字'); return; }
      this.setData({ text, hasText: true, source: 1 });
    } catch (error) { if (view.visible(this) && account.revision === sessionView().revision) showError(error); }
  },
  async save() {
    const account = sessionView();
    if (!offlineScope() || this.data.busy || this.data.selecting || this.data.voiceState!=='idle'
      || (!this.data.text.trim() && !this.data.files.length)) return;
    const attempt = textSaveFor(this);
    this.setData({ busy: true });
    try {
      const { text, source, files } = this.data;
      const current = () => sameTextSave(this, attempt) && sessionView().revision === account.revision;
      const result = await saveNew(attempt, {content:text,sourceType:files.length?2:source}, files,
        checkDuplicate => mediaDraft(this).prepare(account.revision,files,(id,state,progress=0)=>{
          if(current()) this.setData({files:this.data.files.map(f=>f.id===id?{...f,state,progress}:f)});
        },checkDuplicate), current);
      if (result==='cancelled' || !sameTextSave(this, attempt)) return;
      resetMediaDraft(this);
      this.setData(emptyDraft);
      if (view.visible(this)) {
        notify(result === 'offline' ? '已存本机，待同步' : '已收纳', true);
        if (result === 'online') void this.refresh();
      }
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
    const attempt=textSaveFor(this);
    this.setData({selecting:true});
    try {
      const photos=await choosePhotos(9-this.data.files.filter(f=>f.kind==='image').length);
      if(!sameTextSave(this,attempt)) return;
      this.setData({files:[...this.data.files,...photos.map(f=>({id:f.id,kind:'image' as const,local:f.path,durationMs:0}))]});
    } catch(error) { if(view.visible(this)) showError(error); }
    finally { if(sameTextSave(this,attempt))this.setData({selecting:false}); }
  },
  async captureVoice() {
    if (!view.visible(this) || this.data.busy || this.data.retry || this.data.selecting || this.data.voiceState !== 'idle') return;
    if (this.data.files.some(f => f.kind === 'voice')) { notify('移除原语音后可重新录制'); return; }
    const attempt = textSaveFor(this);
    await startVoice(this, (voiceState, clip) => {
      if (!sameTextSave(this, attempt)) return;
      this.setData({ voiceState, focused: false,
        ...(clip ? { files: [...this.data.files, { id: clip.id, kind: 'voice', local: clip.path, durationMs: clip.durationMs }] } : {}) });
    });
  },
  finishRecording() { stopVoice(this); },
  cancelRecording() { cancelVoice(this); },
  async openMedia(event:MiniEvent<{id:string}>) {
    if (this.data.voiceState !== 'idle') return;
    const file=this.data.files.find(f=>f.id===event.detail.id);
    if(!file||file.kind!=='image')return;
    try {await openImage(file,()=>view.visible(this));} catch(error){if(view.visible(this))showError(error);}
  },
  removeMedia(event:MiniEvent<{id:string}>) {
    if (this.data.busy || this.data.retry || this.data.voiceState !== 'idle') return;
    mediaDraft(this).remove(sessionView().revision,event.detail.id);
    this.setData({files:this.data.files.filter(f=>f.id!==event.detail.id)});
  },
  login() { return goLogin(this); },
  open(event: MiniEvent<{ id: string }>) { if (sessionView().profile) detail(event.detail.id); },
  seeAll() { openInbox(); },
});
