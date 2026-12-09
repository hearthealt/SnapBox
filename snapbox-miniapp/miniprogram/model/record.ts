import { shiftDay, supportsZone, wallClock } from './calendar';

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

export function shortDate(iso: string, zone?: string): string {
  const date = new Date(iso);
  return (wallClock(date, zone) ?? wallClock(date))?.day.slice(5) ?? '';
}
export function friendlyTime(iso: string, now = new Date(), zone?: string): string {
  const active = zone && supportsZone(zone) ? zone : undefined;
  const value = wallClock(new Date(iso),active), today = wallClock(now,active)?.day;
  if (!value || !today) return '';
  const { day, time } = value;
  const prefix = day === today ? '今天' : day === shiftDay(today,-1) ? '昨天'
    : day === shiftDay(today,1) ? '明天' : day.slice(5);
  return `${prefix} ${time}`;
}
