/**
 * Natural-language time parser for the mock planner (and anything else that needs "4pm",
 * "in 20 minutes", "tomorrow 9am", "next friday at 3", "every weekday at 9").
 * Pure, deterministic, timezone-aware (Intl only). Times resolve in `tz`; results are UTC Dates.
 */
import { zonedParts, zonedTime, type Repeat } from '../util/time.ts';

export interface ParsedWhen {
  at: Date;
  repeat?: Repeat;
  /** The input with every matched time phrase removed and tidied ("call the florist"). */
  rest: string;
  /** The matched phrases, in input order (for debugging / UI hints). */
  matched: string[];
}

const MIN = 60_000;
const UNIT_MS: Record<string, number> = { m: MIN, h: 60 * MIN, d: 24 * 60 * MIN, w: 7 * 24 * 60 * MIN };

const WEEKDAY_FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAY_ABBR: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6,
};
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PART_OF_DAY: Record<string, number> = { morning: 9, afternoon: 14, evening: 18, night: 20, tonight: 20 };

interface Span {
  start: number;
  end: number;
  text: string;
}

function weekdayIndex(word: string): number {
  const w = word.toLowerCase();
  const full = WEEKDAY_FULL.indexOf(w);
  if (full >= 0) return full;
  return WEEKDAY_ABBR[w] ?? -1;
}

function monthIndex(word: string): number {
  return MONTHS.indexOf(word.toLowerCase().slice(0, 3));
}

function to24h(hour: number, minute: number, meridiem: string | undefined): { h: number; m: number } | null {
  const mer = meridiem?.replace(/\./g, '').toLowerCase();
  let h = hour;
  if (minute < 0 || minute > 59) return null;
  if (mer === 'am' || mer === 'pm') {
    if (h < 1 || h > 12) return null;
    if (mer === 'am') h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
  } else if (h > 23) {
    return null;
  }
  return { h, m: minute };
}

/**
 * Parse the first time expression(s) in `input`. Returns null when the text has no
 * recognisable time. Rules:
 * - "in N minutes/hours/days/weeks", "in an hour", "in half an hour" → relative to now.
 * - A clock time with no day → today, or tomorrow if that time already passed.
 * - A day with no clock time → 9:00 (or the part-of-day default: morning 9, afternoon 14, evening 18, night 20).
 * - A bare "at 1".."at 7" (no am/pm) is read as afternoon/evening (17:00 for "at 5").
 * - Weekday names resolve to the next such day; today only when the time is still ahead
 *   (and never for "next <weekday>").
 */
export function parseWhen(input: string, now: Date, tz: string): ParsedWhen | null {
  const spans: Span[] = [];
  const take = (m: RegExpExecArray): void => {
    spans.push({ start: m.index, end: m.index + m[0].length, text: m[0].trim() });
  };
  const free = (m: RegExpExecArray): boolean =>
    !spans.some((s) => m.index < s.end && m.index + m[0].length > s.start);

  // 1) Relative durations.
  let relativeMs: number | undefined;
  {
    const re = /\bin\s+(half\s+an?\s+hour|an?\s+hour\s+and\s+a\s+half|an?|\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w)?\b/gi;
    for (let m = re.exec(input); m; m = re.exec(input)) {
      const qty = m[1].toLowerCase().replace(/\s+/g, ' ');
      if (qty.startsWith('half')) {
        relativeMs = 30 * MIN;
      } else if (qty.includes('and a half')) {
        relativeMs = 90 * MIN;
      } else {
        if (!m[2]) continue; // "in 2" with no unit is not a duration
        const n = qty === 'a' || qty === 'an' ? 1 : Number(qty);
        const unit = m[2].toLowerCase()[0];
        relativeMs = n * UNIT_MS[unit === 'w' ? 'w' : unit];
      }
      take(m);
      break;
    }
  }

  // 2) Recurrence.
  let repeat: Repeat | undefined;
  let repeatWeekday: number | undefined;
  {
    const re = /\b(every\s*day|everyday|daily|every\s+weekday|on\s+weekdays|weekdays|every\s+week|weekly|every\s+month|monthly|every\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat))\b/gi;
    const m = re.exec(input);
    if (m) {
      const w = m[1].toLowerCase().replace(/\s+/g, ' ');
      if (m[2]) {
        repeat = 'weekly';
        repeatWeekday = weekdayIndex(m[2]);
      } else if (w.includes('weekday')) repeat = 'weekdays';
      else if (w.includes('day') || w === 'daily') repeat = 'daily';
      else if (w.includes('week')) repeat = 'weekly';
      else repeat = 'monthly';
      take(m);
    }
  }

  // 3) Day: today / tonight / tomorrow / day after tomorrow / weekday / month-date.
  let dayOffset: number | undefined;
  let weekday: number | undefined;
  let weekdayNext = false;
  let date: { month: number; day: number } | undefined;
  let partHour: number | undefined;
  {
    const re = /\b(?:on\s+)?(the\s+day\s+after\s+tomorrow|day\s+after\s+tomorrow|today|tonight|tomorrow|tmrw|tmr)\b/gi;
    for (let m = re.exec(input); m; m = re.exec(input)) {
      if (!free(m)) {
          re.lastIndex = m.index + 1;
          continue;
        }
      const w = m[1].toLowerCase();
      if (w.includes('after')) dayOffset = 2;
      else if (w === 'today') dayOffset = 0;
      else if (w === 'tonight') {
        dayOffset = 0;
        partHour = PART_OF_DAY.tonight;
      } else dayOffset = 1;
      take(m);
      break;
    }
  }
  if (dayOffset === undefined && repeatWeekday === undefined) {
    const re = /\b(?:(next|this|on|coming)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\b/gi;
    for (let m = re.exec(input); m; m = re.exec(input)) {
      if (!free(m)) {
          re.lastIndex = m.index + 1;
          continue;
        }
      const isAbbr = WEEKDAY_FULL.indexOf(m[2].toLowerCase()) < 0;
      if (isAbbr && !m[1]) continue; // "sat"/"sun" alone are too ambiguous
      weekday = weekdayIndex(m[2]);
      weekdayNext = m[1]?.toLowerCase() === 'next';
      take(m);
      break;
    }
  }
  if (dayOffset === undefined && weekday === undefined) {
    const dm = new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b`, 'gi');
    const md = new RegExp(`\\b(?:on\\s+)?${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi');
    let m = dm.exec(input);
    if (m && free(m)) {
      date = { day: Number(m[1]), month: monthIndex(m[2]) + 1 };
      take(m);
    } else {
      m = md.exec(input);
      if (m && free(m)) {
        date = { day: Number(m[2]), month: monthIndex(m[1]) + 1 };
        take(m);
      }
    }
    if (date && (date.day < 1 || date.day > 31)) return null;
  }

  // 4) Clock time.
  let time: { h: number; m: number } | undefined;
  {
    const patterns: Array<[RegExp, (m: RegExpExecArray) => { h: number; m: number } | null]> = [
      [/\b(?:at\s+|by\s+|@\s*|around\s+)?(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?)?(?=\W|$)/gi, (m) => to24h(Number(m[1]), Number(m[2]), m[3])],
      [/\b(?:at\s+|by\s+|@\s*|around\s+)?(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?=\W|$)/gi, (m) => to24h(Number(m[1]), 0, m[2])],
      [/\b(?:at\s+|by\s+|around\s+)(noon|midday|midnight)\b/gi, (m) => (m[1].toLowerCase() === 'midnight' ? { h: 0, m: 0 } : { h: 12, m: 0 })],
      [/\b(noon|midday|midnight)\b/gi, (m) => (m[1].toLowerCase() === 'midnight' ? { h: 0, m: 0 } : { h: 12, m: 0 })],
      [/\b(?:at|by|around)\s+(\d{1,2})\b(?!\s*(?:%|min|hour|hr|day|week|guest|people|pax|minutes))/gi, (m) => {
        const h = Number(m[1]);
        if (h > 23) return null;
        return { h: h >= 1 && h <= 7 ? h + 12 : h, m: 0 };
      }],
    ];
    for (const [re, conv] of patterns) {
      re.lastIndex = 0;
      for (let m = re.exec(input); m; m = re.exec(input)) {
        if (!free(m)) {
          re.lastIndex = m.index + 1;
          continue;
        }
        const t = conv(m);
        if (!t) continue;
        time = t;
        take(m);
        break;
      }
      if (time) break;
    }
  }
  if (!time) {
    const re = /\b(?:in\s+the\s+|this\s+|tomorrow\s+)?(morning|afternoon|evening|night)\b/gi;
    for (let m = re.exec(input); m; m = re.exec(input)) {
      if (!free(m)) {
          re.lastIndex = m.index + 1;
          continue;
        }
      partHour = PART_OF_DAY[m[1].toLowerCase()];
      if (/^tomorrow/i.test(m[0].trim()) && dayOffset === undefined) dayOffset = 1;
      take(m);
      break;
    }
  }
  if (!time && partHour !== undefined) time = { h: partHour, m: 0 };

  const rest = tidy(input, spans);
  const matched = spans.sort((a, b) => a.start - b.start).map((s) => s.text);

  // Relative wins over everything except recurrence.
  if (relativeMs !== undefined) {
    return { at: new Date(now.getTime() + relativeMs), repeat, rest, matched };
  }

  const hasDay = dayOffset !== undefined || weekday !== undefined || date !== undefined || repeatWeekday !== undefined;
  if (!time && !hasDay && !repeat) return null;
  const t = time ?? { h: 9, m: 0 };
  const today = zonedParts(now, tz);

  let at: Date;
  if (date) {
    at = zonedTime(today.year, date.month, date.day, t.h, t.m, tz);
    if (at.getTime() <= now.getTime()) at = zonedTime(today.year + 1, date.month, date.day, t.h, t.m, tz);
  } else if (weekday !== undefined || repeatWeekday !== undefined) {
    const target = (weekday ?? repeatWeekday)!;
    let ahead = (target - today.weekday + 7) % 7;
    if (ahead === 0 && weekdayNext) ahead = 7;
    at = zonedTime(today.year, today.month, today.day + ahead, t.h, t.m, tz);
    if (at.getTime() <= now.getTime()) at = zonedTime(today.year, today.month, today.day + ahead + 7, t.h, t.m, tz);
  } else if (dayOffset !== undefined) {
    at = zonedTime(today.year, today.month, today.day + dayOffset, t.h, t.m, tz);
    // "today at 9am" when it's already noon: the user means the next 9am.
    if (dayOffset === 0 && at.getTime() <= now.getTime()) at = zonedTime(today.year, today.month, today.day + 1, t.h, t.m, tz);
  } else {
    at = zonedTime(today.year, today.month, today.day, t.h, t.m, tz);
    if (at.getTime() <= now.getTime()) at = zonedTime(today.year, today.month, today.day + 1, t.h, t.m, tz);
  }
  if (repeat === 'weekdays') {
    while ([0, 6].includes(zonedParts(at, tz).weekday)) {
      const p = zonedParts(at, tz);
      at = zonedTime(p.year, p.month, p.day + 1, t.h, t.m, tz);
    }
  }
  return { at, repeat, rest, matched };
}

/** Remove matched spans and dangling connectors ("to", "at", "on", "by"), collapse whitespace. */
function tidy(input: string, spans: Span[]): string {
  let out = '';
  let pos = 0;
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    out += input.slice(pos, s.start) + ' ';
    pos = s.end;
  }
  out += input.slice(pos);
  out = out.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    out = out
      .replace(/^(?:to|that|about|at|on|by|for|,|-|:)\s+/i, '')
      .replace(/\s+(?:at|on|by|from|for|in|,|-)$/i, '')
      .replace(/[\s,;:.!-]+$/, '')
      .trim();
  }
  return out;
}

/** Human-friendly rendering in `tz`: "today 4:00 pm", "tomorrow 9:00 am", "Fri 18 Dec, 3:00 pm". */
export function formatWhen(at: Date, now: Date, tz: string): string {
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })
    .format(at)
    .toLowerCase();
  const a = zonedParts(at, tz);
  const n = zonedParts(now, tz);
  const dayDiff = Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(n.year, n.month - 1, n.day)) / 86_400_000);
  if (dayDiff === 0) return `today ${time}`;
  if (dayDiff === 1) return `tomorrow ${time}`;
  if (dayDiff === -1) return `yesterday ${time}`;
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(at);
  return `${day}, ${time}`;
}
