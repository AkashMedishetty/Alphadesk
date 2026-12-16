/** Pure view-model helpers (no Svelte) — merged timeline, grouping, counts. Unit-tested in Node. */
import type { AgencyEvent, InboxMessage, Reminder, RunSheetItem, Approval } from '../../../shared/protocol.ts';
import { dayKey } from './time.ts';

export type TimelineKind = 'event' | 'run' | 'reminder';

export interface TimelineItem {
  key: string;
  kind: TimelineKind;
  at: string;
  title: string;
  sub?: string;
  done: boolean;
  href: string;
  id: string;
  live?: boolean;
  delayedMin?: number;
}

const ms = (iso: string) => Date.parse(iso);

/** Effective time of a run-sheet item including any day-of delay. */
export function runAt(r: RunSheetItem): number {
  return ms(r.at) + (r.delayedMin ?? 0) * 60000;
}

export function todayTimeline(
  input: { events: AgencyEvent[]; runsheet: RunSheetItem[]; reminders: Reminder[] },
  now: Date,
): TimelineItem[] {
  const today = dayKey(now);
  const out: TimelineItem[] = [];
  const titleById = new Map(input.events.map((e) => [e.id, e.title]));
  for (const e of input.events) {
    if (e.status === 'cancelled' || dayKey(e.startsAt) !== today) continue;
    out.push({
      key: 'e' + e.id,
      kind: 'event',
      id: e.id,
      at: e.startsAt,
      title: e.title,
      sub: [e.client, e.venue].filter(Boolean).join(' · '),
      done: e.status === 'done' || e.status === 'wrap',
      live: e.status === 'live',
      href: '/events/' + e.id,
    });
  }
  for (const r of input.runsheet) {
    const at = new Date(runAt(r)).toISOString();
    if (dayKey(at) !== today) continue;
    out.push({
      key: 'r' + r.id,
      kind: 'run',
      id: r.id,
      at,
      title: r.title,
      sub: [titleById.get(r.eventId), r.owner].filter(Boolean).join(' · '),
      done: r.done,
      delayedMin: r.delayedMin,
      href: '/events/' + r.eventId,
    });
  }
  for (const r of input.reminders) {
    if (dayKey(r.dueAt) !== today) continue;
    out.push({
      key: 'm' + r.id,
      kind: 'reminder',
      id: r.id,
      at: r.dueAt,
      title: r.text,
      sub: r.repeat ? 'Repeats ' + r.repeat : undefined,
      done: r.done,
      href: '/reminders',
    });
  }
  return out.sort((a, b) => ms(a.at) - ms(b.at) || a.key.localeCompare(b.key));
}

export function upcomingEvents(events: AgencyEvent[], now: Date, days = 7): AgencyEvent[] {
  const start = now.getTime();
  const end = start + days * 86400_000;
  const today = dayKey(now);
  return events
    .filter((e) => e.status !== 'cancelled' && e.status !== 'done')
    .filter((e) => {
      const t = ms(e.startsAt);
      return t <= end && (t >= start || dayKey(e.startsAt) === today || e.status === 'live');
    })
    .sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
}

export type EventBucket = 'upcoming' | 'live' | 'leads' | 'done';

export function eventBucket(e: AgencyEvent): EventBucket {
  switch (e.status) {
    case 'live':
    case 'wrap':
      return 'live';
    case 'lead':
      return 'leads';
    case 'done':
    case 'cancelled':
      return 'done';
    default:
      return 'upcoming';
  }
}

export interface Thread {
  key: string;
  channel: InboxMessage['channel'];
  title: string;
  last: InboxMessage;
  unread: number;
  triage?: InboxMessage['triage'];
  count: number;
  draftApprovalId?: string;
}

const TRIAGE_RANK = { urgent: 0, 'needs-reply': 1, fyi: 2 } as const;

/** Groups messages by threadKey, newest thread first. Thread triage = most severe unread triage. */
export function groupThreads(msgs: InboxMessage[]): Thread[] {
  const map = new Map<string, Thread>();
  const sorted = [...msgs].sort((a, b) => ms(a.receivedAt) - ms(b.receivedAt));
  for (const m of sorted) {
    let t = map.get(m.threadKey);
    if (!t) {
      t = { key: m.threadKey, channel: m.channel, title: '', last: m, unread: 0, count: 0 };
      map.set(m.threadKey, t);
    }
    t.last = m;
    t.count++;
    if (m.direction === 'in') {
      t.title = m.from;
      if (!m.read) t.unread++;
    } else if (!t.title) t.title = m.to ?? m.from;
    if (m.draftApprovalId) t.draftApprovalId = m.draftApprovalId;
    if (m.triage && m.direction === 'in' && (!m.read || !t.triage)) {
      if (!t.triage || TRIAGE_RANK[m.triage] < TRIAGE_RANK[t.triage]) t.triage = m.triage;
    }
  }
  return [...map.values()].sort((a, b) => ms(b.last.receivedAt) - ms(a.last.receivedAt));
}

export interface NeedsYou {
  approvals: number;
  urgent: number;
  due: number;
}

export function needsYou(input: { approvals: Approval[]; inbox: InboxMessage[]; reminders: Reminder[] }, now: Date): NeedsYou {
  const horizon = now.getTime() + 60 * 60000;
  return {
    approvals: input.approvals.filter((a) => a.state === 'pending').length,
    urgent: input.inbox.filter((m) => m.direction === 'in' && !m.read && m.triage === 'urgent').length,
    due: input.reminders.filter((r) => !r.done && ms(r.dueAt) <= horizon).length,
  };
}

export type ReminderGroup = 'overdue' | 'today' | 'upcoming' | 'done';

export function reminderGroup(r: Reminder, now: Date): ReminderGroup {
  if (r.done) return 'done';
  if (ms(r.dueAt) < now.getTime()) return dayKey(r.dueAt) === dayKey(now) ? 'today' : 'overdue';
  return dayKey(r.dueAt) === dayKey(now) ? 'today' : 'upcoming';
}

/**
 * Day-of mode: items are worked through in order, so the earliest undone item that has already
 * started is "current"; the one after it is "next". Before anything starts, only "next" is set.
 */
export function dayOfFocus(items: RunSheetItem[], now: number): { current?: RunSheetItem; next?: RunSheetItem; remaining: RunSheetItem[] } {
  const open = items.filter((i) => !i.done).sort((a, b) => runAt(a) - runAt(b));
  if (!open.length) return { remaining: [] };
  if (runAt(open[0]) <= now) return { current: open[0], next: open[1], remaining: open.slice(2) };
  return { next: open[0], remaining: open.slice(1) };
}

export function money(n: number | undefined, currency = 'INR'): string {
  if (n == null) return '—';
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${currency} ${Math.round(n)}`;
  }
}
