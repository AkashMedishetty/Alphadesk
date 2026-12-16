import { describe, expect, it } from 'vitest';
import { Outbox } from '../src/lib/outbox.ts';
import { MemoryKV } from '../src/lib/kv.ts';
import { StationError, type Station } from '../src/lib/station.ts';
import type { Attendee } from '../src/lib/types.ts';

function fakeStation(script: { fail?: (op: string, n: number) => Error | null } = {}) {
  const calls: Array<{ op: string; arg: unknown }> = [];
  let n = 0;
  let nextId = 100;
  const go = async <T,>(op: string, arg: unknown, v: () => T): Promise<T> => {
    const err = script.fail?.(op, n++);
    calls.push({ op, arg });
    if (err) throw err;
    return v();
  };
  const st = {
    kind: 'mock',
    checkin: (ref: unknown) => go('checkin', ref, () => ({ attendee: { id: '1' } as Attendee, alreadyCheckedIn: false })),
    register: (a: { first: string; last: string }) => go('register', a, () => ({ id: String(nextId++), code: 'W', first: a.first, last: a.last, printedCount: 0 }) as Attendee),
    patchAttendee: (id: string, p: unknown) => go('patch', { id, p }, () => ({ id }) as Attendee),
    print: (r: unknown) => go('print', r, () => ({ id: 'j1', state: 'queued' })),
  } as unknown as Station;
  return { st, calls };
}

const offline = () => new StationError('down', 0, 'network');

describe('Outbox', () => {
  it('persists and replays in order', async () => {
    const kv = new MemoryKV();
    const ob = new Outbox(kv);
    await ob.add({ kind: 'checkin', ref: { id: '1' } });
    await ob.add({ kind: 'patch', id: '1', patch: { first: 'Anitha' } });
    await ob.add({ kind: 'print', attendeeId: '1', template: 'a6-portrait' });
    // survives a reload
    const ob2 = new Outbox(kv);
    await ob2.ready();
    expect(ob2.pending).toBe(3);
    const { st, calls } = fakeStation();
    const r = await ob2.replay(st);
    expect(r).toMatchObject({ done: 3, failed: 0, remaining: 0, stoppedOffline: false });
    expect(calls.map((c) => c.op)).toEqual(['checkin', 'patch', 'print']);
    expect(ob2.pending).toBe(0);
    expect(await new Outbox(kv).list()).toEqual([]);
  });

  it('stops on network errors and resumes later without losing anything', async () => {
    const ob = new Outbox(new MemoryKV());
    await ob.add({ kind: 'checkin', ref: { id: '1' } });
    await ob.add({ kind: 'checkin', ref: { id: '2' } });
    let down = true;
    const { st, calls } = fakeStation({ fail: (op, n) => (down && n === 1 ? offline() : null) });
    const r1 = await ob.replay(st);
    expect(r1).toMatchObject({ done: 1, remaining: 1, stoppedOffline: true });
    down = false;
    const r2 = await ob.replay(st);
    expect(r2).toMatchObject({ done: 1, remaining: 0 });
    expect(calls.filter((c) => c.op === 'checkin').map((c) => (c.arg as { id: string }).id)).toEqual(['1', '2', '2']);
  });

  it('moves definitive rejections aside so they never block the queue', async () => {
    const ob = new Outbox(new MemoryKV());
    await ob.add({ kind: 'checkin', ref: { id: 'gone' } });
    await ob.add({ kind: 'checkin', ref: { id: '2' } });
    const { st } = fakeStation({ fail: (_op, n) => (n === 0 ? new StationError('Attendee not found', 404, 'http') : null) });
    const r = await ob.replay(st);
    expect(r).toMatchObject({ done: 1, failed: 1, remaining: 0 });
    expect(ob.failed[0]!.lastError).toBe('Attendee not found');
    await ob.clearFailed();
    expect(ob.failed).toHaveLength(0);
  });

  it('retries 5xx a few times before giving up', async () => {
    const ob = new Outbox(new MemoryKV());
    await ob.add({ kind: 'checkin', ref: { id: '1' } });
    const { st } = fakeStation({ fail: () => new StationError('boom', 500, 'http') });
    for (let i = 0; i < 4; i++) expect((await ob.replay(st)).stoppedOffline).toBe(true);
    const r = await ob.replay(st);
    expect(r.failed).toBe(1);
  });

  it('rewrites temporary walk-up ids after the registration replays', async () => {
    const ob = new Outbox(new MemoryKV());
    await ob.add({ kind: 'register', tempId: 'local-1', data: { first: 'Zed', last: 'Zulu' } });
    await ob.add({ kind: 'checkin', ref: { id: 'local-1' } });
    await ob.add({ kind: 'patch', id: 'local-1', patch: { company: 'X' } });
    await ob.add({ kind: 'print', attendeeId: 'local-1' });
    const { st, calls } = fakeStation();
    const r = await ob.replay(st);
    expect(r.registered.get('local-1')?.id).toBe('100');
    expect(calls.slice(1).map((c) => JSON.stringify(c.arg))).toEqual([
      JSON.stringify({ id: '100' }),
      JSON.stringify({ id: '100', p: { company: 'X' } }),
      JSON.stringify({ attendeeId: '100' }),
    ]);
  });

  it('shares one replay between concurrent callers and notifies listeners', async () => {
    const ob = new Outbox(new MemoryKV());
    const seen: number[] = [];
    ob.onChange((n) => seen.push(n));
    await ob.add({ kind: 'checkin', ref: { id: '1' } });
    const { st, calls } = fakeStation();
    const [a, b] = await Promise.all([ob.replay(st), ob.replay(st)]);
    expect(a).toBe(b);
    expect(calls).toHaveLength(1);
    expect(seen).toEqual([1, 0]);
  });
});
