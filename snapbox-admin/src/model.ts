export type Settings = {
  loginEnabled: boolean; registrationEnabled: boolean; remindersEnabled: boolean; reminderTemplateId: string;
  ocrEnabled: boolean; voiceEnabled: boolean; uploadsEnabled: boolean;
  imageMiB: number; voiceMiB: number; slowMs: number;
  miniappSessionDays: number; adminSessionHours: number;
};
export type SettingsView = {
  version: string; source: 'DEPLOYMENT' | 'DATABASE'; settings: Settings; appId: string;
  credential: 'MISSING' | 'CONFIGURED' | 'ERROR'; masterKeyReady: boolean;
  storeReady: boolean; readable: boolean; ocrReady: boolean; voiceReady: boolean; targetState: string; lastCheck: { outcome: string; summary: string; checkedAt: string } | null;
};
export type Verification = { passed: boolean; templateChecked: boolean; message: string; wxCode: number | null; checkedAt: string };
export type Revision = { version: string; settings: Settings; operator: string; changedAt: string };
export type Page<T> = { items: T[]; total: number; page: number; size: number };
export type UserRow = { id: string; nickname?: string | null; hasAvatar?: boolean; status: string;
  createdAt: string; lastLoginAt: string | null; records: number; bytes: number };
export type RecordRow = { id: string; title: string; nickname: string | null; contentType: number;
  source: 'text' | 'image' | 'voice'; status: 'ACTIVE' | 'DONE' | 'ARCHIVED' | 'TRASH'; favorite: boolean; createdAt: string };
export type RecordAttachment = { id: string; kind: 'image' | 'voice'; bytes: number; width: number; height: number;
  durationMs: number; hasThumbnail: boolean; textStatus: string; extractedText: string | null };
export type RecordDetail = { record: RecordRow; content: string | null; note: string | null;
  recognizedData: Record<string, unknown> | null; recognitionOverride: Record<string, unknown> | null;
  zoneId: string; updatedAt: string; deletedAt: string | null; purgeAfter: string | null; remindAt: string | null;
  reminderRepeat: string; reminderZone: string | null; deliveryStatus: string | null; tags: string[]; attachments: RecordAttachment[] };
export type Count = { label: string; count: number };
export type AuditRow = { id: string; operator: string | null; action: string; outcome: string; version: string | null;
  summary: string; requestId: string | null; createdAt: string };
export type CollectionActivity = { savingUsers: number; sources: Count[] };
export type Overview = { users: number; newUsers: number; newRecords: number; records: number; images: number;
  voices: number; queued: number; failedReminders: number; zone: string;
  days: { date: string; users: number; records: number }[]; activity?: CollectionActivity };

export function collectionShares(sources: Count[]) {
  const rows = (['text', 'image', 'voice'] as const).map(label => ({
    label, count: sources.find(source => source.label === label)?.count ?? 0,
  }));
  const total = rows.reduce((sum, { count }) => sum + count, 0);
  return rows.map(row => ({ ...row, share: total ? row.count / total : 0 }));
}
export type Storage = { records: Count[]; sources: Count[]; media: {kind: string; count: number; bytes: number}[];
  disk: {total: number; usable: number} | null };
export type Operations = { dbUp: boolean; disk: Storage['disk']; ocr: boolean; voice: boolean;
  jobs: {kind: string; status: string; count: number}[]; reminders: Count[]; failures: Count[]; sampledAt: string };

export function recognitionCounts(jobs: Operations['jobs']) {
  const rows = new Map<string, { status: string; image: number; voice: number }>();
  // 每个状态并排对比图片和录音；没有返回的组合表示该类任务数为零。
  for (const { kind, status, count } of jobs) {
    if (kind !== 'image' && kind !== 'voice') continue;
    const row = rows.get(status) ?? { status, image: 0, voice: 0 };
    row[kind] += count;
    rows.set(status, row);
  }
  const order = ['PENDING', 'RUNNING', 'READY', 'EMPTY', 'FAILED'];
  const rank = (status: string) => order.includes(status) ? order.indexOf(status) : order.length;
  return [...rows.values()].sort((a, b) => rank(a.status) - rank(b.status));
}

export const settingsLabels: Record<keyof Settings, string> = {
  loginEnabled: '允许微信登录', registrationEnabled: '开放新用户注册',
  miniappSessionDays: '小程序登录有效期（天）', adminSessionHours: '管理台登录有效期（小时）',
  remindersEnabled: '微信订阅通知',
  reminderTemplateId: '提醒模板 ID', ocrEnabled: '图片文字提取', voiceEnabled: '语音转写', uploadsEnabled: '新附件上传',
  imageMiB: '图片上限（MiB）', voiceMiB: '语音上限（MiB）', slowMs: '慢请求阈值（ms）',
};
export function bytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 1024) return `${value} B`;
  const power = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / (1024 ** power)).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} ${['B', 'KiB', 'MiB', 'GiB', 'TiB'][power]}`;
}
export function changes(previous: Settings, next: Settings) {
  return (Object.keys(settingsLabels) as (keyof Settings)[]).filter(key => previous[key] !== next[key])
    .map(key => ({ key, label: settingsLabels[key], before: previous[key], after: next[key] }));
}
export function labelValue(value: string | boolean | number) {
  return typeof value === 'boolean' ? value ? '开启' : '关闭' : value === '' ? '未设置' : String(value);
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false,
});
export function time(value: string | null) { return value ? dateFormat.format(new Date(value)) : '—'; }
