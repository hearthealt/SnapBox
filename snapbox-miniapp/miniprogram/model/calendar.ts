const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const zones = [
  { id: 'Asia/Shanghai', label: '中国标准时间' }, { id: 'Asia/Tokyo', label: '东京' },
  { id: 'Asia/Singapore', label: '新加坡' }, { id: 'Asia/Kolkata', label: '印度标准时间' },
  { id: 'Australia/Sydney', label: '悉尼' }, { id: 'Pacific/Auckland', label: '奥克兰' },
  { id: 'UTC', label: '协调世界时（UTC）' }, { id: 'Europe/London', label: '伦敦' },
  { id: 'Europe/Paris', label: '巴黎' }, { id: 'America/New_York', label: '美国东部' },
  { id: 'America/Chicago', label: '美国中部' }, { id: 'America/Denver', label: '美国山地' },
  { id: 'America/Los_Angeles', label: '美国太平洋' },
];
const fixed = new Map([['Asia/Shanghai', 480], ['Asia/Tokyo', 540], ['Asia/Singapore', 480], ['Asia/Kolkata', 330], ['UTC', 0]]);
const formats = new Map<string, Intl.DateTimeFormat | null>();
const pad = (n: number): string => String(n).padStart(2, '0');

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (formats.has(zone)) return formats.get(zone) ?? null;
  let format: Intl.DateTimeFormat | null = null;
  try {
    const candidate = new Intl.DateTimeFormat('en-GB', { timeZone: zone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (candidate.formatToParts(new Date(0)).some(part => part.type === 'hour')) format = candidate;
  } catch { /* 旧运行环境可能没有 Intl 或不支持指定时区。 */ }
  formats.set(zone, format);
  return format;
}

export function supportsZone(zone: string): boolean { return fixed.has(zone) || formatter(zone) !== null; }
export function availableZones() { return zones.filter(({id}) => supportsZone(id)); }

export function wallClock(value: Date, zone?: string): { day: string; time: string } | undefined {
  if (!Number.isFinite(value.getTime())) return;
  const format = zone ? formatter(zone) : null;
  if (format) {
    const parts = Object.fromEntries(format.formatToParts(value).map(({type,value:part}) => [type,part]));
    return { day: `${parts.year.padStart(4,'0')}-${parts.month}-${parts.day}`, time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}` };
  }
  if (zone) {
    const offset = fixed.get(zone);
    if (offset === undefined) return;
    // 不支持 Intl 时只提供现代日期的固定时区；不猜测夏令时地区的偏移。
    const shifted = new Date(value.getTime() + offset * MINUTE);
    return { day: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth()+1)}-${pad(shifted.getUTCDate())}`,
      time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}` };
  }
  return { day: `${value.getFullYear()}-${pad(value.getMonth()+1)}-${pad(value.getDate())}`,
    time: `${pad(value.getHours())}:${pad(value.getMinutes())}` };
}

function utcStamp(day: string, time = '00:00'): number {
  if (!DATE.test(day) || !TIME.test(time)) return NaN;
  const stamp = Date.parse(`${day}T${time}:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day ? stamp : NaN;
}

export function shiftDay(day: string, days: number): string {
  const stamp = utcStamp(day);
  return Number.isFinite(stamp) ? new Date(stamp + days * DAY).toISOString().slice(0,10) : '';
}

/** 将账号时区的日期和时间转成绝对时间。跳过的时刻不可选，重复时刻取较早的一次。 */
export function wallInstant(day: string, time: string, zone?: string): Date | undefined {
  const stamp = utcStamp(day,time);
  if (!Number.isFinite(stamp)) return;
  if (!zone) {
    const result = new Date(`${day}T${time}:00`), wall = wallClock(result);
    return wall?.day === day && wall.time === time ? result : undefined;
  }
  if (!supportsZone(zone)) return;
  let earliest = Infinity;
  for (const probe of [stamp - DAY, stamp, stamp + DAY]) {
    const wall = wallClock(new Date(probe), zone);
    if (!wall) continue;
    const offset = utcStamp(wall.day,wall.time) - probe;
    const at = stamp - offset, verified = wallClock(new Date(at),zone);
    if (verified?.day === day && verified.time === time) earliest = Math.min(earliest, at);
  }
  return Number.isFinite(earliest) ? new Date(earliest) : undefined;
}

function dayStart(day: string, zone: string): Date | undefined {
  const start = wallInstant(day,'00:00',zone);
  if (start || !Number.isFinite(utcStamp(day)) || !supportsZone(zone)) return start;
  // 少数时区在午夜切换夏令时，取该日第一个有效分钟作为查询边界。
  for (let n = 1; n < 180; n++) {
    const at = wallInstant(day,`${pad(Math.floor(n/60))}:${pad(n%60)}`,zone);
    if (at) return at;
  }
  return undefined;
}

/** 日期筛选的末日包含整天，接口的 endAt 则为下一天的开始（不含）。 */
export function dateBounds(start: string, end: string, zone: string): { startAt?: string; endAt?: string } | undefined {
  if (start && end && start > end) return;
  const first = start ? dayStart(start,zone) : undefined;
  const after = end ? dayStart(shiftDay(end,1),zone) : undefined;
  if (start && !first || end && !after) return;
  // 即使末日格式不合法，也不向接口发送部分条件。
  return { startAt: first?.toISOString(), endAt: after?.toISOString() };
}
