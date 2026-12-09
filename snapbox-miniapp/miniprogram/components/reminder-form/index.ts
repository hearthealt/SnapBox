import { dateAt, dateKey, localInstant, timeKey } from '../../model/record';
import { notify } from '../../platform/actions';

type Preset = '' | 'hour' | 'morning';
type Data = { date: string; time: string; today: string; editing: boolean; preset: Preset; wechat: boolean };
type Methods = {
  setPreset(event: MiniEvent): void; setDate(event: MiniInput): void; setTime(event: MiniInput): void;
  setWechat(event: MiniEvent<{value:boolean}>): void; save(): void; cancel(): void; clear(): void;
};
Component<{ at: string; busy: boolean; wechatAvailable: boolean; wechatScheduled: boolean }, Data, Methods>({
  properties: { at: { type: String, value: '' }, busy: { type: Boolean, value: false },
    wechatAvailable: { type: Boolean, value: false }, wechatScheduled: { type: Boolean, value: false } },
  data: { date: '', time: '', today: '', editing: false, preset: '', wechat: false },
  lifetimes: {
    attached() {
      const now = new Date();
      const existing = this.data.at ? new Date(this.data.at) : undefined;
      const morning = dateAt(now, 1);
      const value = existing && existing.getTime() > now.getTime() ? existing : morning;
      this.setData({ date: dateKey(value), time: timeKey(value), today: dateKey(now), editing: Boolean(existing), wechat: this.data.wechatScheduled,
        preset: dateKey(value) === dateKey(morning) && timeKey(value) === timeKey(morning) ? 'morning' : '' });
    },
  },
  methods: {
    setPreset(event) {
      const preset = event.currentTarget.dataset.preset;
      if (this.data.busy || (preset !== 'hour' && preset !== 'morning')) return;
      const now = new Date();
      const value = preset === 'hour' ? new Date(now.getTime() + 3_600_000) : dateAt(now, 1);
      // 快捷选项只填写草稿，点保存才提交提醒。
      this.setData({ preset, date: dateKey(value), time: timeKey(value), today: dateKey(now) });
    },
    setDate(event) { if (!this.data.busy) this.setData({ date: event.detail.value, preset: '' }); },
    setTime(event) { if (!this.data.busy) this.setData({ time: event.detail.value, preset: '' }); },
    setWechat(event) { if (!this.data.busy) this.setData({ wechat: event.detail.value === true }); },
    save() {
      if (this.data.busy) return;
      const value = localInstant(this.data.date, this.data.time);
      if (!value || value.getTime() <= Date.now()) { notify('请选择未来时间'); return; }
      this.triggerEvent('submit', { at: value.toISOString(), wechat: this.data.wechatAvailable && this.data.wechat });
    },
    cancel() { if (!this.data.busy) this.triggerEvent('dismiss'); },
    clear() { if (!this.data.busy && this.data.editing) this.triggerEvent('clear'); },
  },
});
