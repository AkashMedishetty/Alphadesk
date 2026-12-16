import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/lib/app.svelte.ts';
import { MockStation } from '../src/mock/station.ts';
import { MemoryKV } from '../src/lib/kv.ts';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await wait(5);
  }
}

let apps: App[] = [];
afterEach(() => {
  apps.forEach((a) => a.dispose());
  apps = [];
});

async function boot(opts: { attendees?: number } = {}) {
  const station = new MockStation({ attendees: opts.attendees ?? 50, speed: 0.01, latencyMs: 1 });
  const kv = new MemoryKV();
  const app = new App();
  apps.push(app);
  await app.boot({ station, kv });
  await until(() => app.conn === 'online' && app.attendeeCount > 0);
  await until(() => app.sse);
  return { app, station, kv };
}

describe('kiosk flow against the mock station', () => {
  it('search → print → job progress over events → success', async () => {
    const { app } = await boot();
    const hit = app.search('anita rao')[0]!;
    expect(hit.item.code).toBe('ORB-00003');
    await app.startPrint(hit.item);
    expect(app.route.name).toBe('printing');
    expect(app.flow?.via).toBe('station');
    await until(() => app.route.name === 'success');
    expect(app.flow?.job?.state).toBe('done');
    await until(() => (app.attendee(hit.item.id)?.printedCount ?? 0) === 1);
    expect(app.attendee(hit.item.id)?.checkedInAt).toBeTruthy();
  });

  it('a failed job shows the error and retry prints it', async () => {
    const { app, station } = await boot();
    station.failNextJob('Out of paper (manual feed)');
    const a = app.search('anita')[0]!.item;
    await app.startPrint(a);
    await until(() => !!app.flow?.error);
    expect(app.flow!.error).toMatch(/Out of paper/);
    expect(app.route.name).toBe('printing');
    await app.retryFlow();
    await until(() => app.route.name === 'success');
  });

  it('offline: check-in, walk-up and print are queued, then replayed on reconnect', async () => {
    const { app, station, kv } = await boot();
    station.setOffline(true);
    app.conn = 'offline';
    const a = app.search('anita')[0]!.item;
    await app.startPrint(a);
    expect(app.route.name).toBe('success');
    expect(app.flow?.via).toBe('queued');
    const w = await app.register({ first: 'Walk', last: 'Upper', company: 'Nowhere', category: 'VIP' });
    expect(w.pending).toBe(true);
    expect(w.category).toBe('Delegate'); // VIP isn't a walk-up category → first allowed
    await app.startPrint(w);
    expect(app.pendingOps).toBe(4); // checkin + print, register + print
    expect(((await kv.get<unknown[]>('outbox')) ?? []).length).toBe(4);

    station.setOffline(false);
    await app.connect();
    await until(() => app.pendingOps === 0);
    const real = app.search('walk upper')[0]!.item;
    expect(real.pending).toBeUndefined();
    expect(real.id).not.toMatch(/^local-/);
    await until(() => (app.attendee(real.id)?.printedCount ?? 0) >= 1, 4000);
  });

  it('typo fixes respect the allowed fields', async () => {
    const { app } = await boot();
    const a = app.search('anita rao')[0]!.item;
    const saved = await app.fixTypo(a, { first: 'Anitha', company: 'Saffron Hotels', title: 'CEO' } as never);
    expect(saved.first).toBe('Anitha');
    expect(saved.company).toBe('Saffron Hotels');
    expect(saved.title).toBe('Event Producer');
  });

  it('reprint gate follows the policy', async () => {
    const { app } = await boot();
    const printed = app.search('maximilian van der berg')[0]!.item;
    expect(printed.printedCount).toBe(1);
    expect(app.reprintGate(printed)).toBe('pin');
    app.settings.reprintPolicy = 'allow';
    expect(app.reprintGate(printed)).toBe('ok');
    app.settings.reprintPolicy = 'deny';
    expect(app.reprintGate(printed)).toBe('deny');
    expect(app.reprintGate({ ...printed, printedCount: 0 })).toBe('ok');
  });

  it('staff PIN: verify online, cached for offline, wrong PIN rejected', async () => {
    const { app, station } = await boot();
    expect(await app.verifyPin('0000')).toBe(false);
    expect(await app.verifyPin('1234')).toBe(true);
    await wait(5);
    station.setOffline(true);
    expect(await app.verifyPin('1234')).toBe(true);
    expect(await app.verifyPin('9999')).toBe(false);
  });

  it('boots instantly from the IndexedDB cache when the station is down', async () => {
    const { kv, app: first } = await boot();
    first.dispose();
    const station = new MockStation({ attendees: 5, speed: 0.01, latencyMs: 1 });
    station.setOffline(true);
    const app = new App();
    apps.push(app);
    await app.boot({ station, kv });
    expect(app.attendeeCount).toBeGreaterThan(40);
    await until(() => app.conn === 'offline');
    expect(app.search('anita rao')[0]!.item.code).toBe('ORB-00003');
  });

  it('mock import dry-run vs real import', async () => {
    const { app, station } = await boot();
    const { SAMPLE_CSV } = await import('../src/mock/data.ts');
    const mapping = { code: 0, first: 1, last: 2, company: 3, title: 4, category: 5, email: 6, phone: 7 };
    const dry = await station.importCsv(SAMPLE_CSV, mapping, { dryRun: true });
    expect(dry).toMatchObject({ created: 5, updated: 0, skipped: 1 });
    expect(app.search('rhea kapoor')).toHaveLength(0);
    await station.importCsv(SAMPLE_CSV, mapping);
    await app.refresh(true);
    expect(app.search('rhea kapoor')[0]!.item.code).toBe('REG-9001');
  });
});
