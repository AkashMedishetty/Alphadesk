/** Time formatting in the user's timezone. Formatters are cached (Intl construction is slow on old tablets). */

let tz: string = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
})();

const cache = new Map<string, Intl.DateTimeFormat>();

export function setTimeZone(next: string | null | undefined) {
  if (!next) return;
  try {
    new Intl.DateTimeFormat('en', { timeZone: next });
    tz = next;
    cache.clear();
  } catch {
    /* invalid zone: keep current */
  }
}

export function getTimeZone() {
  return tz;
}

function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, { ...opts, timeZone: tz });
    cache.set(key, f);
  }
  return f;
}

const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));

export const fmtTime = (d: Date | string | number) =>
  fmt('t', { hour: 'numeric', minute: '2-digit' }).format(toDate(d));
export const fmtDay = (d: Date | string | number) =>
  fmt('d', { weekday: 'short', day: 'numeric', month: 'short' }).format(toDate(d));
export const fmtLongDate = (d: Date | string | number) =>
  fmt('ld', { weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(d));
export const fmtWeekday = (d: Date | string | number) => fmt('wd', { weekday: 'short' }).format(toDate(d));
export const fmtDayNum = (d: Date | string | number) => fmt('dn', { day: 'numeric' }).format(toDate(d));
export const fmtMonth = (d: Date | string | number) => fmt('mo', { month: 'short' }).format(toDate(d));

/** YYYY-MM-DD of a moment in the user's timezone. */
export function dayKey(d: Date | string | number): string {
  const parts = fmt('key', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(toDate(d));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function hourIn(d: Date | string | number): number {
  const parts = fmt('h', { hour: 'numeric', hourCycle: 'h23' }).formatToParts(toDate(d));
  return Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
}

export function greeting(now: Date): string {
  const h = hourIn(now);
  if (h < 5) return 'Working late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** "in 5 min", "2 h ago", "Tue 14 Dec" — compact relative label. */
export function relative(d: Date | string | number, now = Date.now()): string {
  const t = toDate(d).getTime();
  const diff = t - now;
  const abs = Math.abs(diff);
  const m = Math.round(abs / 60000);
  if (m < 1) return 'now';
  if (m < 60) return diff > 0 ? `in ${m} min` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return diff > 0 ? `in ${h} h` : `${h} h ago`;
  const days = Math.round(h / 24);
  if (days < 7) return diff > 0 ? `in ${days} d` : `${days} d ago`;
  return fmtDay(t);
}

/** "12:04" style countdown (mm:ss under an hour, h:mm:ss above). Negative → overdue. */
export function countdown(ms: number): string {
  const neg = ms < 0;
  let s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const body = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return neg ? `-${body}` : body;
}

/** Local datetime-input value ("YYYY-MM-DDTHH:mm") → ISO string, interpreted in the browser zone. */
export function localInputToIso(v: string): string {
  return new Date(v).toISOString();
}

export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
