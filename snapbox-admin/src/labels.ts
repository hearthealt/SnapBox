export const recordStates: Record<string, string> = { ACTIVE: '进行中', DONE: '已完成', ARCHIVED: '已归档', TRASH: '回收站' };
export type StatusTone = 'neutral' | 'info' | 'positive' | 'warning' | 'negative';
export const recordTones: Partial<Record<string, StatusTone>> = { ACTIVE: 'info', DONE: 'positive', TRASH: 'warning' };
export const userStates: Record<string, string> = { ACTIVE: '正常', LOCKED: '锁定', PENDING_DELETION: '待注销' };
export const mediaNames: Record<string, string> = { text: '文字', image: '图片', voice: '录音' };
export const jobStates: Record<string, string> = { PENDING: '待处理', RUNNING: '处理中', READY: '已识别', EMPTY: '未识别到内容', FAILED: '失败' };
export const reminderStates: Record<string, string> = { PENDING: '待通知', SENDING: '发送中', SENT: '已发送', FAILED: '失败', UNKNOWN: '未确认', EXPIRED: '已失效' };
export const actions: Record<string, string> = { LOGIN: '登录', LOGOUT: '退出', REAUTH: '验证密码', VERIFY_WECHAT: '检查微信',
  PUBLISH_CONFIG: '发布配置', ROLLBACK_CONFIG: '回退配置', VIEW_RECORDS: '查询收纳', VIEW_RECORD: '查看收纳详情', VIEW_ATTACHMENT: '查看附件' };
export const number = (value: number) => value.toLocaleString('zh-CN');
