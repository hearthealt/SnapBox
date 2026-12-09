import type { RecordSummary } from '../api/records';
import { STATUS, TYPES, friendlyTime, shortDate } from './record';

export interface Summary {
  id: string;
  version: number;
  title: string;
  icon: string;
  cover: string;
  coverPath?: string;
  meta: string;
  cardMeta: string;
  labels: string[];
  reminder: boolean;
  warm: boolean;
  favorite: boolean;
  statusLabel?: string;
}

/** 列表使用服务端摘要，不把详情正文塞入 Tab 页的数据绑定。 */
export function presentSummary(row: RecordSummary, zone?: string): Summary {
  const type = TYPES[row.contentType];
  return {
    id: row.id, version: row.version, title: row.title, icon: type.icon,
    cover: '', coverPath: row.coverPath, meta: `${type.label} · ${friendlyTime(row.createdAt,undefined,zone)}`, cardMeta: shortDate(row.createdAt,zone),
    labels: [], reminder: Boolean(row.remindAt), warm: Boolean(row.remindAt), favorite: row.favorite,
    statusLabel: row.status === 0 ? '' : STATUS[row.status],
  };
}
