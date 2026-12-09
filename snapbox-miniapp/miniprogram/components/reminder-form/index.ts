import { shiftDay, wallClock, wallInstant } from '../../model/calendar';
import { notify } from '../../platform/actions';
import { repeatOptions } from '../../model/reminder';
import type { ReminderRepeat } from '../../model/reminder';

type Preset = '' | 'hour' | 'morning';
type Data = { date: string; time: string; today: string; editing: boolean; preset: Preset; wechat: boolean; exactAt: string; repeatIndex: number; repeatLabels: string[] };
type Methods = {
  setPreset(event: MiniEvent): void; setDate(event: MiniInput): void; setTime(event: MiniInput): void;
  setRepeat(event: MiniInput): void; setWechat(event: MiniEvent<{value:boolean}>): void; save(): void; cancel(): void; clear(): void;
};
Component<{ at: string; zoneId: string; repeat: ReminderRepeat; busy: boolean; wechatAvailable: boolean; wechatScheduled: boolean }, Data, Methods>({
  properties: { at: { type: String, value: '' }, zoneId: { type: String, value: '' }, repeat: { type: String, value: 'once' }, busy: { type: Boolean, value: false },
    wechatAvailable: { type: Boolean, value: false }, wechatScheduled: { type: Boolean, value: false } },
  data: { date: '', time: '', today: '', editing: false, preset: '', wechat: false, exactAt: '', repeatIndex: 0, repeatLabels: repeatOptions.map(option=>option.label) },
  lifetimes: {
    attached() {
      const now = new Date(), zone = this.data.zoneId || undefined;
      const today = wallClock(now,zone)?.day ?? '';
      const tomorrow = shiftDay(today,1);
      const existing = this.data.at && Date.parse(this.data.at) > now.getTime() ? wallClock(new Date(this.data.at),zone) : undefined;
      const date = existing?.day ?? tomorrow, time = existing?.time ?? '09:00';
      const repeatIndex=Math.max(0,repeatOptions.findIndex(option=>option.value===this.data.repeat));
      this.setData({ date, time, today, repeatIndex, editing: Boolean(this.data.at), wechat: this.data.wechatScheduled,
        preset: date === tomorrow && time === '09:00' ? 'morning' : '', exactAt: existing ? this.data.at : '' });
    },
  },
  methods: {
    setPreset(event) {
      const preset = event.currentTarget.dataset.preset;
      if (this.data.busy || (preset !== 'hour' && preset !== 'morning')) return;
      const now = new Date(), zone = this.data.zoneId || undefined;
      const today = wallClock(now,zone)?.day;
      const instant = new Date(Math.floor(now.getTime()/60_000)*60_000 + 3_600_000);
      const wall = wallClock(instant,zone);
      if (!today || !wall) { notify('当前微信不支持所选时区'); return; }
      // 一小时后和未变更的预约保留绝对时间，避免秋季时钟回拨时改到另一段同名时间。
      this.setData({ preset, today, date: preset === 'hour' ? wall.day : shiftDay(today,1), time: preset === 'hour' ? wall.time : '09:00',
        exactAt: preset === 'hour' ? instant.toISOString() : '' });
    },
    setDate(event) { if (!this.data.busy) this.setData({ date: event.detail.value, preset: '', exactAt: '' }); },
    setTime(event) { if (!this.data.busy) this.setData({ time: event.detail.value, preset: '', exactAt: '' }); },
    setRepeat(event) {
      const repeatIndex=Number(event.detail.value);
      if (!this.data.busy && Number.isInteger(repeatIndex) && repeatOptions[repeatIndex]) this.setData({repeatIndex});
    },
    setWechat(event) { if (!this.data.busy) this.setData({ wechat: event.detail.value === true }); },
    save() {
      if (this.data.busy) return;
      if (!this.data.today) { notify('当前微信不支持所选时区'); return; }
      const value = this.data.exactAt ? new Date(this.data.exactAt) : wallInstant(this.data.date, this.data.time, this.data.zoneId || undefined);
      if (!value) { notify('该日期和时间不可用，请重新选择'); return; }
      if (value.getTime() <= Date.now()) { notify('请选择未来时间'); return; }
      const repeat=repeatOptions[this.data.repeatIndex]?.value;
      this.triggerEvent('submit', { at: value.toISOString(), wechat: this.data.wechatAvailable && this.data.wechat,
        ...(repeat && repeat!=='once' ? {repeat} : {}) });
    },
    cancel() { if (!this.data.busy) this.triggerEvent('dismiss'); },
    clear() { if (!this.data.busy && this.data.editing) this.triggerEvent('clear'); },
  },
});
