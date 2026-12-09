import { pad } from '../../model/record';
import { notify } from '../../platform/actions';

const players = new WeakMap<object, WxInnerAudioContext>();

Component<
  { path: string; durationMs: number; removable: boolean; locked: boolean },
  { time: string; playing: boolean },
  { toggle(): void; stop(reset?: boolean): void; remove(): void }
>({
  properties: { path: { type: String, value: '' }, durationMs: { type: Number, value: 0 },
    removable: { type: Boolean, value: false }, locked: { type: Boolean, value: false } },
  data: { time: '0:00', playing: false },
  observers: {
    path() { this.stop(); },
    durationMs(value: number) {
      const seconds = Math.ceil(value / 1000);
      this.setData({ time: `${Math.floor(seconds / 60)}:${pad(seconds % 60)}` });
    },
  },
  lifetimes: { detached() { this.stop(false); } },
  pageLifetimes: { hide() { this.stop(); } },
  methods: {
    toggle() {
      if (players.has(this)) { this.stop(); return; }
      if (!this.data.path) return;
      try {
        const audio = wx.createInnerAudioContext?.();
        if (!audio) { notify('当前微信版本不支持播放语音'); return; }
        players.set(this, audio);
        this.setData({ playing: true });
        audio.onEnded(() => { if (players.get(this) === audio) this.stop(); });
        audio.onError(() => {
          if (players.get(this) !== audio) return;
          this.stop();
          notify('无法播放语音');
        });
        audio.src = this.data.path;
        audio.play();
      } catch {
        this.stop();
        notify('无法播放语音');
      }
    },
    stop(reset = true) {
      const player = players.get(this);
      if (!player) return;
      players.delete(this);
      try { player.destroy(); } catch { /* already released */ }
      if (reset) this.setData({ playing: false });
    },
    remove() { if (this.data.removable && !this.data.locked) { this.stop(); this.triggerEvent('remove'); } },
  },
});
