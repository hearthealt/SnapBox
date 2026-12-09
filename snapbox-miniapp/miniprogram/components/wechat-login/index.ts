import { localAvatar, nicknameError } from '../../model/profile';
import { notify, showError } from '../../platform/actions';
import { beginProfileLogin, cancelProfileLogin, finishProfileLogin, hasProfileLogin, restoreSession, sessionView } from '../../state/session';

type Step = '' | 'checking' | 'avatar' | 'nickname';
const initial = { step: '' as Step, avatar: '', nickname: '', suggestedNickname: '', keyboard: 0, saving: false, error: '' };
const runtimes = new WeakMap<object, { sequence: number; visible: boolean }>();

type Methods = {
  start(): Promise<void>; pickAvatar(event: MiniEvent<{avatarUrl?: string}>): void;
  updateNickname(event: MiniInput): void; keyboardChange(event: MiniEvent<{height: number}>): void;
  submit(event: MiniEvent<{value: {nickname?: string}}>): Promise<void>;
  close(): void; reset(): void; preventScroll(): void;
};

Component<{}, typeof initial, Methods>({
  data: initial,
  lifetimes: {
    attached() { runtimes.set(this, { sequence: 0, visible: true }); },
    detached() { runtimes.delete(this); cancelProfileLogin(this); },
  },
  pageLifetimes: {
    show() {
      const state = runtimes.get(this);
      if (state) state.visible = true;
      if (this.data.step && this.data.step !== 'checking' && !hasProfileLogin(this)) this.reset();
    },
    hide() {
      const state = runtimes.get(this);
      if (state) state.visible = false;
      this.setData({ keyboard: 0 });
    },
  },
  methods: {
    async start() {
      const state = runtimes.get(this);
      if (!state?.visible || this.data.step) return;
      const sequence = ++state.sequence;
      const live = () => runtimes.get(this) === state && state.sequence === sequence;
      let needsSetup = false;
      this.setData({ step: 'checking', error: '' });
      try {
        // 可恢复的会话先复用；只有用户主动点入口才允许请求新微信凭证。
        if (sessionView().recovery !== 'idle' && await restoreSession()) return;
        if (!live()) return;
        const setup = await beginProfileLogin(this);
        if (live() && setup) {
          needsSetup = true;
          this.setData({ step: setup.needsAvatar ? 'avatar' : 'nickname', suggestedNickname: setup.suggestedNickname });
        }
      } catch (error) {
        if (live() && state.visible) showError(error);
      } finally {
        if (live() && !needsSetup) this.reset();
      }
    },
    pickAvatar(event) {
      if (this.data.saving || (this.data.step !== 'avatar' && this.data.step !== 'nickname') || !hasProfileLogin(this)) return;
      const avatar = localAvatar(event.detail.avatarUrl);
      if (avatar) this.setData({ avatar, step: 'nickname', error: '' });
      else if (runtimes.get(this)?.visible) notify('未能读取头像，请重新选择');
    },
    updateNickname(event) {
      if (this.data.saving || this.data.step !== 'nickname') return;
      const nickname = typeof event.detail.value === 'string' ? event.detail.value : '';
      this.setData({ nickname, error: nicknameError(nickname) });
    },
    keyboardChange(event) {
      if (this.data.step !== 'nickname' || !runtimes.get(this)?.visible) return;
      const height = event.detail.height;
      this.setData({ keyboard: Number.isFinite(height) && height > 0 ? height : 0 });
    },
    async submit(event) {
      const state = runtimes.get(this);
      if (!state?.visible || this.data.saving || this.data.step !== 'nickname') return;
      const sequence = state.sequence;
      const live = () => runtimes.get(this) === state && state.sequence === sequence;
      const nickname = typeof event.detail.value.nickname === 'string' ? event.detail.value.nickname : '';
      const error = nicknameError(nickname);
      if (error) { this.setData({ error }); return; }
      this.setData({ saving: true, error: '' });
      try {
        await finishProfileLogin(this, this.data.avatar, nickname);
        if (live()) this.reset();
      } catch (failure) {
        if (!live()) return;
        if (hasProfileLogin(this)) {
          this.setData({ error: failure instanceof Error ? failure.message : '未能保存资料，请重试' });
        } else {
          this.reset();
          if (state.visible) showError(failure);
        }
      } finally { if (live()) this.setData({ saving: false }); }
    },
    close() { if (!this.data.saving) this.reset(); },
    reset() {
      const state = runtimes.get(this);
      if (!state) return;
      state.sequence++;
      cancelProfileLogin(this);
      this.setData(initial);
    },
    preventScroll() { /* 遮罩不把手势传给下面的页面。 */ },
  },
});
