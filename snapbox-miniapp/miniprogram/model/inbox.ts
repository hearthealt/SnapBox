import type { RecordFilter, RecordSummary } from '../api/records';
import { dateBounds, shiftDay, wallClock } from './calendar';
import { presentSummary } from './presentation';
import type { Summary } from './presentation';
import { STATUS, TYPES } from './record';
import type { Tag } from './record';

export const filterTabs = [
  { id: 'type', name: '类型' }, { id: 'status', name: '状态' },
  { id: 'tag', name: '标签' }, { id: 'date', name: '日期' },
] as const;
export type FilterTab = typeof filterTabs[number]['id'];
type FilterKey = FilterTab | 'favorite';
export interface InboxFilters {
  type: string;
  status: string;
  tag: string;
  favorite: boolean;
  dateStart: string;
  dateEnd: string;
}
export interface FilterChip { id: FilterKey; label: string }
export const defaultFilters: InboxFilters = { type: 'all', status: 'open', tag: 'all', favorite: false, dateStart: '', dateEnd: '' };
export const typeOptions = [{ id: 'all', name: '全部类型', icon: 'inbox' }, ...TYPES.map(({ label, icon }, id) => ({ id: String(id), name: label, icon }))];
const statusIcons = ['clock', 'check', 'inbox'];
export const statusOptions = [{ id: 'open', name: '未归档', icon: 'inbox' }, ...STATUS.map((name, id) => ({ id: String(id), name, icon: statusIcons[id] }))];
const allTags: Tag = { id: 'all', name: '全部标签' };

export function matchingTags(tags: Tag[], input = ''): Tag[] {
  const query = input.trim().toLowerCase();
  return [allTags, ...tags.filter(({ name }) => name.toLowerCase().includes(query))];
}

export function filterChips(filters: InboxFilters, tags: Tag[]): FilterChip[] {
  const { type, status, tag, dateStart: start, dateEnd: end, favorite } = filters;
  const chips: FilterChip[] = [];
  if (type !== 'all') chips.push({ id: 'type', label: typeOptions.find(option => option.id === type)?.name ?? '类型' });
  if (status !== 'open') chips.push({ id: 'status', label: statusOptions.find(option => option.id === status)?.name ?? '状态' });
  if (tag !== 'all') chips.push({ id: 'tag', label: `标签：${tags.find(option => option.id === tag)?.name ?? '已选标签'}` });
  if (start || end) chips.push({ id: 'date', label: start && end ? (start === end ? start : `${start} 至 ${end}`) : start ? `${start} 起` : `截至 ${end}` });
  if (favorite) chips.push({ id: 'favorite', label: '仅看收藏' });
  return chips;
}

export function sameFilters(a: InboxFilters, b: InboxFilters): boolean {
  return a.type === b.type && a.status === b.status && a.tag === b.tag && a.favorite === b.favorite
    && a.dateStart === b.dateStart && a.dateEnd === b.dateEnd;
}

/** 不传状态时使用服务端的「未归档」；结束日期转换成次日零点（不含）。 */
export function inboxQuery(filters: InboxFilters, keyword: string, zone: string): RecordFilter | undefined {
  const bounds = dateBounds(filters.dateStart, filters.dateEnd, zone);
  if (!bounds) return;
  return {
    keyword: keyword || undefined, contentType: filters.type === 'all' ? undefined : Number(filters.type),
    status: filters.status === 'open' ? undefined : Number(filters.status), tagId: filters.tag === 'all' ? undefined : filters.tag,
    favorite: filters.favorite || undefined, ...bounds,
  };
}

interface CatalogItem extends Summary { time: string }
interface InboxDay { day: string; label: string; items: CatalogItem[] }
export interface InboxResults { photos: Summary[]; groups: InboxDay[] }
export const emptyResults: InboxResults = { photos: [], groups: [] };

function dayLabel(day: string, today: string, yesterday: string): string {
  if (!day) return '日期不详';
  if (day === today) return '今天';
  if (day === yesterday) return '昨天';
  const [year, month, date] = day.split('-');
  return `${today.startsWith(`${year}-`) ? '' : `${year}年`}${Number(month)}月${Number(date)}日`;
}

/** 保留接口的顺序、跨页按 ID 去重；图片和按日列表只维护当前模式的一份数据。 */
export function extendResults(previous: InboxResults, rows: RecordSummary[], zone: string, gallery: boolean, now = new Date()): InboxResults {
  const items = gallery ? previous.photos : previous.groups.flatMap(group => group.items);
  const seen = new Set(items.map(({ id }) => id));
  const additions = rows.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (gallery) return { groups: [], photos: [...previous.photos, ...additions.map(row => presentSummary(row, zone))] };

  const clock = (value: Date) => wallClock(value, zone) ?? wallClock(value);
  const today = clock(now)?.day ?? '', yesterday = shiftDay(today, -1);
  const days = new Map(previous.groups.map(group => [group.day, { ...group, label: dayLabel(group.day, today, yesterday), items: group.items.slice() }]));
  for (const row of additions) {
    const stamp = clock(new Date(row.createdAt)), day = stamp?.day ?? '';
    let group = days.get(day);
    if (!group) {
      group = { day, label: dayLabel(day, today, yesterday), items: [] };
      days.set(day, group);
    }
    group.items.push({ ...presentSummary(row, zone), meta: TYPES[row.contentType].label, time: stamp?.time ?? '' });
  }
  return { photos: [], groups: [...days.values()] };
}
