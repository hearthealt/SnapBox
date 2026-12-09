import { MAX_VOICE_DURATION_MS, pad } from '../../model/record';
import type { VoiceState } from '../../platform/voice';

type Clock = { timer?: TimerId };
const clocks = new WeakMap<object, Clock>();

Component<{ state: VoiceState }, { time: string }, { syncClock(): void; stopClock(): void; cancel(): void; finish(): void }>({
  properties: { state: { type: String, value: 'idle' } },
  data: { time: '00:00' },
  observers: { state() { this.syncClock(); } },
  lifetimes: { attached() { this.syncClock(); }, detached() { this.stopClock(); } },
  pageLifetimes: { hide() { this.stopClock(); } },
  methods: {
    syncClock() {
      if (this.data.state !== 'recording') { this.stopClock(); return; }
      if (clocks.has(this)) return;
      const clock: Clock = {};
      const startedAt = Date.now();
      clocks.set(this, clock);
      this.setData({ time: '00:00' });
      const tick = () => {
        if (clocks.get(this) !== clock) return;
        const elapsed = Math.max(0, Math.min(MAX_VOICE_DURATION_MS, Date.now() - startedAt));
        const seconds = Math.floor(elapsed / 1000);
        this.setData({ time: `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}` });
        if (elapsed < MAX_VOICE_DURATION_MS) clock.timer = setTimeout(tick, 1000 - elapsed % 1000);
      };
      clock.timer = setTimeout(tick, 1000);
    },
    stopClock() {
      const clock = clocks.get(this);
      if (clock?.timer !== undefined) clearTimeout(clock.timer);
      clocks.delete(this);
    },
    cancel() { if (this.data.state !== 'idle') this.triggerEvent('cancel'); },
    finish() { if (this.data.state === 'recording') this.triggerEvent('finish'); },
  },
});
