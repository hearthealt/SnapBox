import { PageView } from '../../state/page-view';
import { downloadForSession, restoreSession, saveOwnProfile, sessionView, signIn } from '../../state/session';
import type { RecoveryState } from '../../state/session';

const revisions = new WeakMap<object, number>();
const view = new PageView();

Page({
  data: { nickname: '', avatar: '', selectedAvatar: '', signedIn: false, recovery: 'idle' as RecoveryState, working: false, error: '' },
  onLoad() { this.loadProfile(); },
  onShow() {
    view.show(this, ({ revision, recovery }, visible) => {
      this.setData({ recovery });
      if (visible && !this.data.working && revisions.get(this) !== revision) this.loadProfile();
    });
  },
  onHide() { view.hide(this); },
  onUnload() { view.unload(this); revisions.delete(this); },
  retrySession() { if (!this.data.working) void restoreSession(); },
  loadProfile() {
    const { profile, revision, recovery } = sessionView();
    revisions.set(this, revision);
    this.setData({ nickname: profile?.nickname || '', avatar: '', selectedAvatar: '',
      signedIn: Boolean(profile), recovery, error: '' });
    if (profile?.avatarPath) {
      const source = profile;
      void downloadForSession(revision, profile.avatarPath).then((avatar) => {
        if (revisions.get(this) === revision && sessionView().profile === source) this.setData({ avatar });
      }).catch(() => { /* 读取失败时显示默认头像。 */ });
    }
  },
  chooseAvatar(event: MiniEvent<{ avatarUrl?: string }>) {
    if (this.data.working || this.data.recovery === 'checking' || revisions.get(this) !== sessionView().revision) return;
    const file = event.detail.avatarUrl;
    // chooseAvatar 提供微信的临时文件；不下载或上传任意网络地址。
    if (typeof file === 'string' && file.length <= 2048 && /^(?:wxfile:\/\/|https?:\/\/tmp\/)[^\s]+$/.test(file)) {
      this.setData({ selectedAvatar: file, error: '' });
    }
  },
  undoAvatar() { if (!this.data.working) this.setData({ selectedAvatar: '', error: '' }); },
  async confirm(event: MiniEvent<{ value: { nickname?: string } }>) {
    if (this.data.working || !view.visible(this)) return;
    const before = sessionView();
    if (before.recovery === 'checking') return;
    if (revisions.get(this) !== before.revision) {
      this.loadProfile();
      this.setData({ error: '登录状态已变化，请重新确认' });
      return;
    }
    const nickname = typeof event.detail.value.nickname === 'string' ? event.detail.value.nickname.trim() : '';
    if (Array.from(nickname).length > 32) { this.setData({ error: '昵称最多 32 个字符' }); return; }
    const avatarFile = this.data.selectedAvatar || undefined;
    this.setData({ working: true, error: '' });
    try {
      let account = before;
      if (!account.profile) {
        // 打开资料页或选头像都不登录；只有用户提交表单才换取微信身份。
        const profile = await signIn();
        if (!view.visible(this)) return;
        account = sessionView();
        if (account.revision !== before.revision + 1 || account.profile?.id !== profile.id) {
          throw new Error('登录状态已变化，请重新确认');
        }
        revisions.set(this, account.revision);
        this.setData({ signedIn: true });
      }
      const name = nickname && nickname !== account.profile?.nickname ? nickname : undefined;
      if (name || avatarFile) await saveOwnProfile(account.revision, { nickname: name, avatarFile });
      if (view.visible(this)) wx.navigateBack();
    } catch (error) {
      if (!view.visible(this)) return;
      if (revisions.get(this) !== sessionView().revision) this.loadProfile();
      const message = error instanceof Error ? error.message : '操作失败，请重试';
      this.setData({ error: !before.profile && this.data.signedIn ? `已登录，资料未保存。${message}` : message });
    } finally { if (revisions.has(this)) this.setData({ working: false }); }
  },
});
