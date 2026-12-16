import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/lib/app.svelte.ts';
import { MockStation } from '../src/mock/station.ts';
import { MemoryKV } from '../src/lib/kv.ts';
import { StationError } from '../src/lib/station.ts';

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

  it('reprint: a kiosk print of an already-printed badge is refused; the staff PIN allows it once', async () => {
    const { app } = await boot();
    const printed = app.search('maximilian van der berg')[0]!.item;
    await app.startPrint(printed);
    await until(() => !!app.flow?.error);
    expect(app.flow!.error).toMatch(/already printed/);
    expect(await app.verifyPin('1234')).toBe(true); // what the PIN pad does for "Reprint?"
    await app.startPrint(printed, { reprint: true });
    await until(() => app.route.name === 'success');
    // staff rights were dropped again after the one-off reprint
    await app.startPrint(app.attendee(printed.id)!);
    await until(() => !!app.flow?.error);
    expect(app.flow!.error).toMatch(/already printed/);
  });

  it('a replayed print keeps its requestId, so the station never prints it twice', async () => {
    const { app, station } = await boot();
    const a = app.search('anita rao')[0]!.item;
    const sent: Array<string | undefined> = [];
    const orig = station.print.bind(station);
    let first = true;
    station.print = async (req) => {
      sent.push(req.requestId);
      const job = await orig(req);
      if (first) {
        first = false; // the station accepted it but the answer was lost
        throw new StationError('Station did not answer in 8000 ms', 0, 'timeout');
      }
      return job;
    };
    await app.startPrint(a);
    expect(app.flow?.via).toBe('queued');
    await app.flushOutbox();
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatch(/^kiosk-/);
    expect(sent[1]).toBe(sent[0]);
    expect((await station.jobs()).filter((j) => j.attendeeId === a.id && j.state !== 'done' && j.state !== 'failed').length).toBeLessThanOrEqual(1);
  });

  it('kiosk-only settings stay on the tablet; station settings go to the station', async () => {
    const { app, station, kv } = await boot();
    await app.saveSettings({ eventName: 'Renamed Summit', idleTimeoutS: 45, printPath: 'usb-direct', reprintPolicy: 'deny' });
    expect(app.settings).toMatchObject({ eventName: 'Renamed Summit', idleTimeoutS: 45, printPath: 'usb-direct', reprintPolicy: 'deny' });
    expect((await station.settings()).eventName).toBe('Renamed Summit');
    expect(await kv.get('kioskPrefs')).toEqual({ idleTimeoutS: 45, printPath: 'usb-direct', reprintPolicy: 'deny' });
    // a later station refresh must not wipe this tablet's preferences
    await app.refresh(false);
    expect(app.settings).toMatchObject({ idleTimeoutS: 45, printPath: 'usb-direct' });
    await app.saveSettings({ pin: '4321' });
    expect(await app.verifyPin('4321')).toBe(true);
  });
});
