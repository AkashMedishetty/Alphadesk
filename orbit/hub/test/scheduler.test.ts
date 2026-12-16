import { afterEach, describe, expect, it } from 'vitest';
import { seedDemo } from '../src/core/seed.ts';
import { nextOccurrence, rollForward, zonedParts, zonedTime } from '../src/util/time.ts';
import { makeHub, type TestHub } from './helpers.ts';

const TZ = 'Asia/Kolkata';
let t: TestHub | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('time utils', () => {
  it('converts wall-clock times in a timezone', () => {
    expect(zonedTime(2026, 12, 18, 9, 30, TZ).toISOString()).toBe('2026-12-18T04:00:00.000Z');
    expect(zonedParts(new Date('2026-12-18T04:00:00Z'), TZ)).toMatchObject({ hour: 9, minute: 30, weekday: 5 });
    // DST zone keeps wall-clock time across the change
    const before = zonedTime(2026, 3, 7, 9, 0, 'America/New_York');
    expect(nextOccurrence(before, 'daily', 'America/New_York').toISOString()).toBe('2026-03-08T13:00:00.000Z');
  });

  it('weekdays skip the weekend; monthly clamps; rollForward lands in the future', () => {
    const fri = zonedTime(2026, 12, 18, 9, 30, TZ); // Friday
    expect(zonedParts(nextOccurrence(fri, 'weekdays', TZ), TZ)).toMatchObject({ day: 21, weekday: 1, hour: 9, minute: 30 });
    const jan31 = zonedTime(2027, 1, 31, 10, 0, TZ);
    expect(zonedParts(nextOccurrence(jan31, 'monthly', TZ), TZ)).toMatchObject({ month: 2, day: 28, hour: 10 });
    const now = new Date('2026-12-25T00:00:00Z');
    const rolled = rollForward(fri, 'daily', now, TZ);
    expect(rolled.getTime()).toBeGreaterThan(now.getTime());
    expect(zonedParts(rolled, TZ)).toMatchObject({ day: 25, hour: 9, minute: 30 });
  });
});

describe('scheduler', () => {
  it('fires due reminders once as urgent notices', async () => {
    let now = new Date('2026-12-16T10:00:00Z');
    t = await makeHub({ now: () => now });
    const { store, scheduler } = t.hub;
    const r = store.put('reminders', { userId: 'u', text: 'Call florist', dueAt: '2026-12-16T10:05:00Z' } as never);
    const done = store.put('reminders', { userId: 'u', text: 'done one', dueAt: '2026-12-16T09:00:00Z', done: true } as never);
    expect(scheduler.tick().reminders).toBe(0);
    now = new Date('2026-12-16T10:05:10Z');
    expect(scheduler.tick().reminders).toBe(1);
    const n = store.list('notices').find((x) => x.title === 'Call florist')!;
    expect(n).toMatchObject({ level: 'urgent', href: `/reminders/${r.id}` });
    expect(store.get('reminders', r.id)!.firedAt).toBe(now.toISOString());
    now = new Date('2026-12-16T10:06:00Z');
    expect(scheduler.tick().reminders).toBe(0);
    expect(store.get('reminders', done.id)!.firedAt).toBeUndefined();
  });

  it('rolls repeating reminders forward in the hub timezone', async () => {
    // Friday 09:30 IST weekday stand-up, hub was offline over the weekend → fires once, next is Tuesday
    let now = new Date('2026-12-21T05:00:00Z'); // Mon 10:30 IST
    t = await makeHub({ now: () => now });
    const { store, scheduler } = t.hub;
    const r = store.put('reminders', { userId: 'u', text: 'Stand-up', dueAt: zonedTime(2026, 12, 18, 9, 30, TZ).toISOString(), repeat: 'weekdays' } as never);
    expect(scheduler.tick().reminders).toBe(1);
    const after = store.get('reminders', r.id)!;
    expect(zonedParts(new Date(after.dueAt), TZ)).toMatchObject({ day: 22, weekday: 2, hour: 9, minute: 30 });
    expect(scheduler.tick().reminders).toBe(0);
    now = new Date(Date.parse(after.dueAt) + 1000);
    expect(scheduler.tick().reminders).toBe(1);
    expect(zonedParts(new Date(store.get('reminders', r.id)!.dueAt), TZ)).toMatchObject({ day: 23 });
  });

  it('gives a 10-minute heads-up for run-sheet items of live events only, once', async () => {
    let now = new Date('2026-12-16T12:00:00Z');
    t = await makeHub({ now: () => now });
    const { store, scheduler } = t.hub;
    const live = store.put('events', { title: 'Sangeet', client: 'M', startsAt: '2026-12-16T11:00:00Z', status: 'live' } as never);
    const other = store.put('events', { title: 'Other', client: 'O', startsAt: '2026-12-16T11:00:00Z', status: 'confirmed' } as never);
    store.put('runsheet', { eventId: live.id, at: '2026-12-16T12:08:00Z', title: 'DJ set', owner: 'DJ Kabir' } as never);
    store.put('runsheet', { eventId: live.id, at: '2026-12-16T12:30:00Z', title: 'Dinner' } as never);
    store.put('runsheet', { eventId: live.id, at: '2026-12-16T12:05:00Z', title: 'Done item', done: true } as never);
    const delayed = store.put('runsheet', { eventId: live.id, at: '2026-12-16T11:55:00Z', title: 'Speeches', delayedMin: 12 } as never);
    store.put('runsheet', { eventId: other.id, at: '2026-12-16T12:05:00Z', title: 'Not live' } as never);

    expect(scheduler.tick().runsheet).toBe(2); // DJ set (8 min) + delayed speeches (7 min)
    const titles = store.list('notices').map((n) => n.title);
    expect(titles).toContain('In 8 min: DJ set');
    expect(titles).toContain('In 7 min: Speeches');
    expect(scheduler.tick().runsheet).toBe(0);

    now = new Date('2026-12-16T12:21:00Z');
    expect(scheduler.tick().runsheet).toBe(1); // Dinner
    // rescheduling (delay changes) re-arms the heads-up
    store.patch('runsheet', delayed.id, { delayedMin: 30 });
    expect(scheduler.tick().runsheet).toBe(1);
  });
});

describe('demo seed', () => {
  it('seeds a realistic agency once', async () => {
    t = await makeHub();
    const ctx = t.hub.ctx;
    expect(seedDemo(ctx, { db: t.hub.db })).toBe(true);
    const s = t.hub.store;
    expect(s.list('events')).toHaveLength(5);
    expect(new Set(s.list('events').map((e) => e.status)).size).toBeGreaterThanOrEqual(4);
    expect(s.list('events', { status: 'live' })).toHaveLength(1);
    expect(s.list('vendors')).toHaveLength(10);
    expect(s.list('runsheet').length).toBeGreaterThanOrEqual(6);
    expect(s.list('reminders')).toHaveLength(4);
    expect(s.list('inbox')).toHaveLength(6);
    expect(s.list('inbox').filter((m) => m.triage === 'urgent').length).toBeGreaterThan(0);
    expect(s.list('approvals', { state: 'pending' })).toHaveLength(2);
    expect(s.list('sessions')).toHaveLength(2);
    expect(s.list('sessions').every((x) => x.recent.length > 0)).toBe(true);
    expect(s.list('devices')).toHaveLength(3);
    expect(seedDemo(ctx, { db: t.hub.db })).toBe(false);
    // the live event produces a heads-up shortly
    const later = new Date(Date.now() + 5 * 60_000);
    expect(t.hub.scheduler.runsheetHeadsUp(later)).toBeGreaterThanOrEqual(1);
  });
});
