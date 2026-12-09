import { PageView } from '../../state/page-view';
import { downloadForSession, restoreSession, saveOwnProfile, sessionView, signIn } from '../../state/session';
import type { RecoveryState } from '../../state/session';

const revisions = new WeakMap<object, number>();
const view = new PageView();
const nicknameLimit = '昵称最多 32 个字符';
const checkNickname = (nickname: string) => Array.from(nickname).length <= 32 ? '' : nicknameLimit;

Page({
  data: { nickname: '', nicknameReady: false, nicknameError: '', avatar: '', selectedAvatar: '', signedIn: false, recovery: 'idle' as RecoveryState, working: false, usingSavedProfile: false, error: '' },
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
    this.setData({ nickname: profile?.nickname || '', nicknameReady: Boolean(profile?.nickname), nicknameError: '', avatar: '', selectedAvatar: '',
      signedIn: Boolean(profile), recovery, error: '' });
    if (profile?.avatarPath) {
      const source = profile;
      void downloadForSession(revision, profile.avatarPath).then((avatar) => {
        if (revisions.get(this) === revision && sessionView().profile === source) this.setData({ avatar });
      }).catch(() => { /* 读取失败时显示默认头像。 */ });
    }
  },
  updateNickname(event: MiniInput) {
    if (this.data.working || this.data.recovery === 'checking' || revisions.get(this) !== sessionView().revision) return;
    const nickname = typeof event.detail.value === 'string' ? event.detail.value : '';
    const trimmed = nickname.trim(), nicknameError = checkNickname(trimmed);
    // 保留原输入；提交时取表单的最终值，兼容键盘填入微信昵称和安全校验。
    this.setData({ nickname, nicknameReady: Boolean(trimmed) && !nicknameError, nicknameError, error: '' });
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
  confirm(event: MiniEvent<{ value: { nickname?: string } }>) {
    return this.submitAccount('form', event.detail.value.nickname);
  },
  loginExisting() { return this.submitAccount('existing'); },
  async submitAccount(mode: 'form' | 'existing', rawNickname?: string) {
    if (this.data.working || !view.visible(this)) return;
    const before = sessionView();
    const existing = mode === 'existing';
    if (before.recovery === 'checking' || (existing && before.profile)) return;
    if (revisions.get(this) !== before.revision) {
      this.loadProfile();
      this.setData({ error: '登录状态已变化，请重新确认' });
      return;
    }
    const nickname = !existing && typeof rawNickname === 'string' ? rawNickname.trim() : '';
    const avatarFile = !existing ? this.data.selectedAvatar || undefined : undefined;
    if (!existing) {
      const nicknameError = checkNickname(nickname);
      const nicknameReady = Boolean(nickname) && !nicknameError;
      this.setData({ nicknameReady, nicknameError, error: '' });
      if (nicknameError) return;
      // 首次资料表单不能跳过头像和昵称；已有账号入口不读取草稿。
      if (!before.profile && (!avatarFile || !nicknameReady)) {
        const error = !avatarFile && !nicknameReady ? '请先选择头像并填写昵称' : !avatarFile ? '请先选择头像' : '请填写昵称';
        this.setData({ error });
        return;
      }
    }
    this.setData({ working: true, usingSavedProfile: existing, error: '' });
    try {
      let account = before;
      if (!account.profile) {
        const profile = await signIn(existing ? 'saved-profile' : 'standard');
        if (!view.visible(this)) return;
        account = sessionView();
        if (account.revision !== before.revision + 1 || account.profile?.id !== profile.id) {
          throw new Error('登录状态已变化，请重新确认');
        }
        if (existing) this.loadProfile();
        else {
          revisions.set(this, account.revision);
          this.setData({ signedIn: true });
        }
      }
      const name = nickname && nickname !== account.profile?.nickname ? nickname : undefined;
      if (!existing && (name || avatarFile)) await saveOwnProfile(account.revision, { nickname: name, avatarFile });
      if (view.visible(this) && sessionView().revision === account.revision) wx.navigateBack();
    } catch (error) {
      if (!view.visible(this)) return;
      if (revisions.get(this) !== sessionView().revision) this.loadProfile();
      const message = error instanceof Error ? error.message : '操作失败，请重试';
      this.setData({ error: !before.profile && this.data.signedIn ? `已登录，资料未保存。${message}` : message });
    } finally { if (revisions.has(this)) this.setData({ working: false, usingSavedProfile: false }); }
  },
});
