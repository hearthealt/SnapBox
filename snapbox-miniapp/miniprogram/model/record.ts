export type ContentType = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type RecordStatus = 0 | 1 | 2;

export interface Attachment {
  id: string;
  path: string;
}

export interface VoiceAttachment {
  id: string;
  path: string;
  durationMs: number;
}

export const MAX_VOICE_DURATION_MS = 60_000;
export function isVoiceAttachment(value: unknown): value is VoiceAttachment {
  const voice = value as VoiceAttachment | undefined;
  return Boolean(voice && typeof voice.id === 'string' && /^[a-z0-9-]+$/.test(voice.id)
    && typeof voice.path === 'string' && voice.path && Number.isInteger(voice.durationMs)
    && voice.durationMs > 0 && voice.durationMs <= MAX_VOICE_DURATION_MS);
}

export interface Tag { id: string; name: string }

export const TYPES = [
  { label: '文本', icon: 'document' }, { label: '链接', icon: 'link' },
  { label: '电话', icon: 'phone' }, { label: '地址', icon: 'pin' },
  { label: '日期事项', icon: 'clock' }, { label: '金额', icon: 'amount' },
  { label: '图片', icon: 'image' }, { label: '其他', icon: 'inbox' },
] as const;
export const STATUS = ['待处理', '已完成', '已归档'] as const;

let counter = 0;
export function localId(prefix: string): string {
  counter = (counter + 1) % 0xFFFFFF;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function pad(value: number): string { return String(value).padStart(2, '0'); }
export function dateKey(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}
export function timeKey(value: Date): string { return `${pad(value.getHours())}:${pad(value.getMinutes())}`; }
export function dateAt(base: Date, offset: number, hour = 9, minute = 0): Date {
  const value = new Date(base);
  value.setDate(value.getDate() + offset);
  value.setHours(hour, minute, 0, 0);
  return value;
}

export function localInstant(date: string, time: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return;
  const d = new Date(`${date}T${time}:00`);
  if (!Number.isFinite(d.getTime()) || dateKey(d) !== date || timeKey(d) !== time) return;
  return d;
}

export function shortDate(iso: string): string {
  const value = new Date(iso);
  return `${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}
export function friendlyTime(iso: string, now = new Date()): string {
  const value = new Date(iso);
  const day = dateKey(value);
  const prefix = day === dateKey(now) ? '今天'
    : day === dateKey(dateAt(now, -1)) ? '昨天'
      : day === dateKey(dateAt(now, 1)) ? '明天' : shortDate(iso);
  return `${prefix} ${timeKey(value)}`;
}
