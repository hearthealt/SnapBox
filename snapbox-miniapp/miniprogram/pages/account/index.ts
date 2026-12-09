import { localAvatar, nicknameError } from '../../model/profile';
import { readMedia } from '../../state/media-read';
import { PageView } from '../../state/page-view';
import { saveOwnProfile, sessionView } from '../../state/session';

const revisions = new WeakMap<object, number>();
const view = new PageView();

Page({
  data: { nickname: '', avatar: '', selectedAvatar: '', signedIn: false, working: false, error: '' },
  onLoad() { this.loadProfile(); },
  onShow() {
    view.show(this, ({ revision }, visible) => {
      if (visible && !this.data.working && revisions.get(this) !== revision) this.loadProfile();
    });
  },
  onHide() { view.hide(this); },
  onUnload() { view.unload(this); revisions.delete(this); },
  loadProfile() {
    const { profile, revision } = sessionView();
    revisions.set(this, revision);
    this.setData({ nickname: profile?.nickname || '', avatar: '', selectedAvatar: '', signedIn: Boolean(profile), error: '' });
    if (profile?.avatarPath) {
      void readMedia(revision, profile.avatarPath).then((avatar) => {
        if (revisions.get(this) === revision && sessionView().profile === profile) this.setData({ avatar });
      }).catch(() => { /* 读取失败时显示默认头像。 */ });
    }
  },
  updateNickname(event: MiniInput) {
    if (this.data.working || revisions.get(this) !== sessionView().revision) return;
    const nickname = typeof event.detail.value === 'string' ? event.detail.value : '';
    this.setData({ nickname, error: nicknameError(nickname) });
  },
  chooseAvatar(event: MiniEvent<{ avatarUrl?: string }>) {
    if (this.data.working || revisions.get(this) !== sessionView().revision) return;
    const file = localAvatar(event.detail.avatarUrl);
    if (file) this.setData({ selectedAvatar: file, error: '' });
  },
  undoAvatar() { if (!this.data.working) this.setData({ selectedAvatar: '', error: '' }); },
  async confirm(event: MiniEvent<{ value: { nickname?: string } }>) {
    if (this.data.working || !view.visible(this)) return;
    const { profile, revision } = sessionView();
    if (!profile || revisions.get(this) !== revision) { this.loadProfile(); return; }
    const value = event.detail.value.nickname;
    const nickname = typeof value === 'string' ? value.trim() : '';
    const error = nicknameError(nickname);
    if (error) { this.setData({ error }); return; }
    const name = nickname && nickname !== profile.nickname ? nickname : undefined;
    const avatarFile = this.data.selectedAvatar || undefined;
    this.setData({ working: true, error: '' });
    try {
      if (name || avatarFile) await saveOwnProfile(revision, { nickname: name, avatarFile });
      if (view.visible(this) && sessionView().revision === revision) wx.navigateBack();
    } catch (failure) {
      if (!view.visible(this)) return;
      if (revisions.get(this) !== sessionView().revision) this.loadProfile();
      this.setData({ error: failure instanceof Error ? failure.message : '未能保存资料，请重试' });
    } finally { if (revisions.has(this)) this.setData({ working: false }); }
  },
});
