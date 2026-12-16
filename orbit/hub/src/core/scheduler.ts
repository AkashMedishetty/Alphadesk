import type { Logger, Notify } from '../context.ts';
import { errorMessage } from '../util/errors.ts';
import { rollForward, zonedParts } from '../util/time.ts';
import type { ApprovalService } from './approvals.ts';
import type { SqliteStore } from './store.ts';

export const TICK_MS = 15_000;
export const RUNSHEET_LEAD_MS = 10 * 60 * 1000;
const NOTIFIED_KEY = 'scheduler.runsheetNotified';
const NOTIFIED_TTL_MS = 2 * 24 * 60 * 60 * 1000;

export interface TickResult {
  reminders: number;
  runsheet: number;
  expired: number;
}

/** Periodic jobs: due reminders, day-of run-sheet heads-ups, approval expiry. */
export class Scheduler {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private store: SqliteStore,
    private notify: Notify,
    private approvals: ApprovalService,
    private log: Logger,
    private timezone: string,
    private now: () => Date = () => new Date(),
  ) {}

  start(intervalMs = TICK_MS): void {
    if (this.timer) return;
    this.safeTick();
    this.timer = setInterval(() => this.safeTick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private safeTick(): void {
    try {
      this.tick();
    } catch (err) {
      this.log.error('scheduler tick failed', { error: errorMessage(err) });
    }
  }

  tick(now: Date = this.now()): TickResult {
    return {
      reminders: this.fireReminders(now),
      runsheet: this.runsheetHeadsUp(now),
      expired: this.approvals.expire(now),
    };
  }

  fireReminders(now: Date): number {
    const nowMs = now.getTime();
    let fired = 0;
    for (const r of this.store.list('reminders', { done: false })) {
      const dueMs = Date.parse(r.dueAt);
      if (Number.isNaN(dueMs) || dueMs > nowMs) continue;
      if (r.firedAt && Date.parse(r.firedAt) >= dueMs) continue; // already fired for this occurrence
      this.notify.notice({
        level: 'urgent',
        title: r.text,
        body: r.repeat ? `Reminder · repeats ${r.repeat}` : 'Reminder',
        href: `/reminders/${r.id}`,
      });
      const patch: { firedAt: string; dueAt?: string; repeatDay?: number } = { firedAt: now.toISOString() };
      if (r.repeat) {
        // Monthly: remember the original day of month so Jan 31 → Feb 28 → Mar 31 (not Mar 28).
        const anchor = r.repeat === 'monthly' ? (r.repeatDay ?? zonedParts(new Date(dueMs), this.timezone).day) : undefined;
        patch.dueAt = rollForward(new Date(dueMs), r.repeat, now, this.timezone, anchor).toISOString();
        if (anchor !== undefined && r.repeatDay !== anchor) patch.repeatDay = anchor;
      }
      this.store.patch('reminders', r.id, patch);
      fired++;
    }
    return fired;
  }

  runsheetHeadsUp(now: Date): number {
    const live = this.store.list('events', { status: 'live' });
    const notified = this.store.kv.get<Record<string, string>>(NOTIFIED_KEY) ?? {};
    let changed = false;
    // prune old keys
    for (const [k, at] of Object.entries(notified)) {
      if (now.getTime() - Date.parse(at) > NOTIFIED_TTL_MS) {
        delete notified[k];
        changed = true;
      }
    }
    let sent = 0;
    if (live.length > 0) {
      const liveIds = new Set(live.map((e) => e.id));
      const titles = new Map(live.map((e) => [e.id, e.title]));
      for (const item of this.store.list('runsheet', { done: false })) {
        if (!liveIds.has(item.eventId)) continue;
        const startMs = Date.parse(item.at) + (item.delayedMin ?? 0) * 60_000;
        if (Number.isNaN(startMs)) continue;
        const nowMs = now.getTime();
        if (nowMs < startMs - RUNSHEET_LEAD_MS || nowMs >= startMs) continue;
        const key = `${item.id}@${startMs}`;
        if (notified[key]) continue;
        const mins = Math.max(1, Math.round((startMs - nowMs) / 60_000));
        const who = item.owner ? ` · ${item.owner}` : '';
        this.notify.notice({
          level: 'warn',
          title: `In ${mins} min: ${item.title}`,
          body: `${titles.get(item.eventId) ?? 'Live event'}${who}${item.delayedMin ? ` · running ${item.delayedMin} min late` : ''}`,
          href: `/events/${item.eventId}`,
        });
        notified[key] = now.toISOString();
        changed = true;
        sent++;
      }
    }
    if (changed) this.store.kv.set(NOTIFIED_KEY, notified);
    return sent;
  }
}
