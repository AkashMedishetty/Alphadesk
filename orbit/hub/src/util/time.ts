/** Timezone helpers built on Intl only (no deps). Times are stored as UTC ISO strings. */

const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const partsCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function zonedParts(date: Date, tz: string): ZonedParts {
  const out: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(date)) out[p.type] = p.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS.indexOf(out.weekday),
  };
}

/** Offset (ms) of `tz` from UTC at instant `date` (e.g. +5:30 → 19800000). */
export function tzOffsetMs(date: Date, tz: string): number {
  const p = zonedParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The UTC instant for a wall-clock time in `tz`. Month is 1-12; day may overflow (Date.UTC semantics). */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let ts = guess - tzOffsetMs(new Date(guess), tz);
  // second pass handles DST boundaries
  ts = guess - tzOffsetMs(new Date(ts), tz);
  return new Date(ts);
}

/** Same wall-clock time `days` later in `tz`. */
export function addZonedDays(date: Date, days: number, tz: string): Date {
  const p = zonedParts(date, tz);
  const d = zonedTime(p.year, p.month, p.day + days, p.hour, p.minute, tz);
  return new Date(d.getTime() + p.second * 1000 + (date.getTime() % 1000));
}

/**
 * Same wall-clock time `months` later in `tz`, clamped to the month's last day (Jan 31 → Feb 28).
 * `anchorDay` (1-31) is the day to aim for instead of `date`'s own day, so a clamped step does not
 * stick: Jan 31 → Feb 28 → Mar 31 with anchorDay 31.
 */
export function addZonedMonths(date: Date, months: number, tz: string, anchorDay?: number): Date {
  const p = zonedParts(date, tz);
  const target = new Date(Date.UTC(p.year, p.month - 1 + months, 1));
  const ty = target.getUTCFullYear();
  const tm = target.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  const d = zonedTime(ty, tm, Math.min(anchorDay ?? p.day, lastDay), p.hour, p.minute, tz);
  return new Date(d.getTime() + p.second * 1000);
}

export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'monthly';

/** One recurrence step after `from`. `anchorDay` is the monthly day-of-month to keep (see addZonedMonths). */
export function nextOccurrence(from: Date, repeat: Repeat, tz: string, anchorDay?: number): Date {
  switch (repeat) {
    case 'daily':
      return addZonedDays(from, 1, tz);
    case 'weekly':
      return addZonedDays(from, 7, tz);
    case 'monthly':
      return addZonedMonths(from, 1, tz, anchorDay);
    case 'weekdays': {
      let d = addZonedDays(from, 1, tz);
      while ([0, 6].includes(zonedParts(d, tz).weekday)) d = addZonedDays(d, 1, tz);
      return d;
    }
  }
}

/**
 * First occurrence strictly after `now`, stepping from `due` (which is <= now). Bounded for safety.
 * Monthly steps keep `anchorDay` (default: `due`'s own day in `tz`).
 */
export function rollForward(due: Date, repeat: Repeat, now: Date, tz: string, anchorDay?: number): Date {
  const anchor = anchorDay ?? zonedParts(due, tz).day;
  let d = due;
  for (let i = 0; i < 2000 && d.getTime() <= now.getTime(); i++) d = nextOccurrence(d, repeat, tz, anchor);
  return d;
}

export function isoNow(now: Date = new Date()): string {
  return now.toISOString();
}

export function isValidDate(s: string): boolean {
  return !Number.isNaN(Date.parse(s));
}
