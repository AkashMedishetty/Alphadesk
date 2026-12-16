import { afterEach, describe, expect, it } from 'vitest';
import type { ServerMsg } from '../../shared/protocol.ts';
import { BusImpl } from '../src/core/bus.ts';
import { openDb } from '../src/core/db.ts';
import { Realtime } from '../src/core/realtime.ts';
import { SqliteStore } from '../src/core/store.ts';
import { idTime, newId } from '../src/util/id.ts';

function setup() {
  const db = openDb(':memory:');
  const msgs: ServerMsg[] = [];
  const realtime = new Realtime();
  const store = new SqliteStore(db, (m) => msgs.push(m));
  // Capture what the bus broadcasts as well.
  realtime.broadcast = (m) => void msgs.push(m);
  const bus = new BusImpl(store, realtime, db, () => new Date(), 20);
  return { db, store, msgs, bus, realtime };
}

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe('id', () => {
  it('is time-sortable and monotonic', () => {
    const ids = Array.from({ length: 500 }, () => newId());
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(500);
    expect(ids[0]).toHaveLength(26);
    const t = Date.now();
    expect(Math.abs(idTime(newId(t)) - t)).toBeLessThan(5);
  });
});

describe('SqliteStore', () => {
  it('put fills id + defaults and broadcasts upsert', () => {
    const { store, msgs, db } = setup();
    cleanup.push(() => db.close());
    const ev = store.put('events', { title: 'Sangeet', client: 'Mehta', startsAt: '2026-12-20T13:00:00.000Z', status: 'planning' } as never);
    expect(ev.id).toMatch(/^[0-9A-Z]{26}$/);
    expect(ev.vendorIds).toEqual([]);
    expect(ev.issues).toEqual([]);
    expect(ev.updatedAt).toBeTruthy();
    expect(msgs).toEqual([{ t: 'upsert', c: 'events', item: ev }]);
    expect(store.get('events', ev.id)).toEqual(ev);
  });

  it('list filters by equality, recent caps newest-first-then-ascending', () => {
    const { store, db } = setup();
    cleanup.push(() => db.close());
    for (let i = 0; i < 5; i++) store.put('notices', { level: i % 2 ? 'warn' : 'info', title: `n${i}` } as never);
    expect(store.list('notices')).toHaveLength(5);
    expect(store.list('notices', { level: 'warn' }).map((n) => n.title)).toEqual(['n1', 'n3']);
    expect(store.recent('notices', 2).map((n) => n.title)).toEqual(['n3', 'n4']);
    expect(store.count('notices')).toBe(5);
  });

  it('patch merges, drops explicit undefined, broadcasts; remove broadcasts', () => {
    const { store, msgs, db } = setup();
    cleanup.push(() => db.close());
    const v = store.put('vendors', { name: 'Rose', category: 'florist', phone: '+911' } as never);
    msgs.length = 0;
    const p = store.patch('vendors', v.id, { rating: 5, phone: undefined });
    expect(p).toMatchObject({ name: 'Rose', rating: 5 });
    expect(p && 'phone' in p).toBe(false);
    expect(msgs[0]).toMatchObject({ t: 'upsert', c: 'vendors' });
    expect(store.patch('vendors', 'missing', { rating: 1 })).toBeUndefined();
    expect(store.remove('vendors', v.id)).toBe(true);
    expect(msgs.at(-1)).toEqual({ t: 'remove', c: 'vendors', id: v.id });
    expect(store.remove('vendors', v.id)).toBe(false);
  });

  it('kv round-trips without broadcasting', () => {
    const { store, msgs, db } = setup();
    cleanup.push(() => db.close());
    store.kv.set('cursor', { a: 1 });
    expect(store.kv.get('cursor')).toEqual({ a: 1 });
    expect(store.kv.get('nope')).toBeUndefined();
    expect(msgs).toHaveLength(0);
  });

  it('persists to disk (WAL) across reopen', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'orbit-store-'));
    const db1 = openDb(dir);
    const s1 = new SqliteStore(db1, () => {});
    const r = s1.put('reminders', { userId: 'u', text: 'x', dueAt: new Date().toISOString() } as never);
    expect((db1.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    db1.close();
    const db2 = openDb(dir);
    expect(new SqliteStore(db2, () => {}).get('reminders', r.id)).toMatchObject({ text: 'x', done: false });
    db2.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('Bus', () => {
  it('broadcasts every delta and persists answer on flush, before steps', async () => {
    const { store, bus, msgs, db } = setup();
    cleanup.push(() => db.close());
    const cmd = store.put('commands', { userId: 'u', text: 'hi' } as never);
    msgs.length = 0;
    bus.commandDelta(cmd.id, 'Hel');
    bus.commandDelta(cmd.id, 'lo');
    expect(msgs).toEqual([
      { t: 'command.delta', id: cmd.id, text: 'Hel' },
      { t: 'command.delta', id: cmd.id, text: 'lo' },
    ]);
    bus.commandStep(cmd.id, { kind: 'tool', label: 'Searched' });
    const after = store.get('commands', cmd.id)!;
    expect(after.answer).toBe('Hello');
    expect(after.steps).toHaveLength(1);
    expect(after.steps[0].at).toBeTruthy();
    bus.commandDelta(cmd.id, '!');
    await new Promise((r) => setTimeout(r, 50));
    expect(store.get('commands', cmd.id)!.answer).toBe('Hello!');
    bus.setCommandState(cmd.id, 'done');
    expect(store.get('commands', cmd.id)).toMatchObject({ state: 'done' });
    expect(store.get('commands', cmd.id)!.finishedAt).toBeTruthy();
  });

  it('sessionLog persists, updates recent, and reaches only subscribers', () => {
    const { store, bus, db, realtime } = setup();
    cleanup.push(() => db.close());
    const sent: string[] = [];
    const ws = { readyState: 1, send: (d: string) => sent.push(d) };
    realtime.conns.add({ ws: ws as never, deviceId: 'd', userId: 'u', kind: 'tablet', subs: new Set(), alive: true });
    const s = store.put('sessions', { title: 't', goal: 'g' } as never);
    bus.sessionLog({ sessionId: s.id, kind: 'text', text: 'line 1' });
    expect(sent).toHaveLength(0);
    [...realtime.conns][0].subs.add(s.id);
    for (let i = 2; i <= 8; i++) bus.sessionLog({ sessionId: s.id, kind: 'text', text: `line ${i}` });
    expect(sent).toHaveLength(7);
    expect(JSON.parse(sent[0])).toMatchObject({ t: 'session.log', line: { sessionId: s.id, text: 'line 2' } });
    expect(store.get('sessions', s.id)!.recent).toEqual(['line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8']);
    const log = bus.getSessionLog(s.id);
    expect(log).toHaveLength(8);
    expect(bus.getSessionLog(s.id, log[6].at).length).toBeLessThanOrEqual(1);
  });
});
