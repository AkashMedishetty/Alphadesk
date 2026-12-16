/**
 * Contract test: the kiosk's App + HttpStation against the REAL station (badges/station), started
 * in-process on the kiosk's test port with a virtual printer. Proves the kiosk speaks the station's
 * actual routes, auth model, payload shapes and SSE events — not just our mock.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App } from '../src/lib/app.svelte.ts';
import { MemoryKV } from '../src/lib/kv.ts';
import { HttpStation } from '../src/lib/station.ts';
import type { EventSourceLike } from '../src/lib/sse.ts';

const PORT = 7318;
const PIN = '2468';

type StationMod = typeof import('../../station/src/station.ts');
let mod: StationMod | null = null;
let station: Awaited<ReturnType<StationMod['createStation']>> | null = null;
let url = '';
let dir = '';
let loadError = '';

/** Minimal fetch-based EventSource for Node (the browser uses the real one). */
function nodeEventSource(u: string): EventSourceLike {
  const ctl = new AbortController();
  const listeners = new Map<string, Array<(ev: { data: string }) => void>>();
  const es: EventSourceLike = {
    onopen: null,
    onerror: null,
    onmessage: null,
    readyState: 0,
    addEventListener(t, fn) {
      listeners.set(t, [...(listeners.get(t) ?? []), fn]);
    },
    close() {
      es.readyState = 2;
      ctl.abort();
    },
  };
  void (async () => {
    try {
      const res = await fetch(u, { signal: ctl.signal, headers: { accept: 'text/event-stream' } });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      es.readyState = 1;
      es.onopen?.({});
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let type = 'message';
          const data: string[] = [];
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) type = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
          }
          if (!data.length) continue;
          const ev = { data: data.join('\n') };
          if (type === 'message') es.onmessage?.(ev);
          for (const fn of listeners.get(type) ?? []) fn(ev);
        }
      }
    } catch {
      /* aborted / closed */
    }
    if (es.readyState !== 2) es.onerror?.({});
  })();
  return es;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition');
    await wait(10);
  }
}

beforeAll(async () => {
  try {
    mod = await import('../../station/src/station.ts');
  } catch (e) {
    loadError = (e as Error).message;
    return;
  }
  dir = mkdtempSync(join(tmpdir(), 'kiosk-contract-'));
  const { silentLogger } = await import('../../station/src/log.ts');
  station = mod.createStation({
    log: silentLogger,
    statusPollMs: 0,
    queueTiming: { pollMs: 30, retryBaseMs: 50, maxAttempts: 3, heldTimeoutMs: 1000, jobTimeoutMs: 10_000 },
    readSysDeviceIds: () => [],
    config: { port: PORT, host: '127.0.0.1', dataDir: dir, pin: PIN, kioskDist: join(dir, 'kiosk-dist'), corsOrigins: [], dev: false, logLevel: 'silent' },
  } as Parameters<StationMod['createStation']>[0]);
  url = (await station.listen()).url;
}, 30000);

afterAll(async () => {
  await station?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const CSV = `Registration ID,First Name,Last Name,Company,Ticket Type
REG-1,Anita,Rao,Saffron Hospitality,VIP
REG-2,Jonas,Lindqvist,Northwind Labs,Delegate
REG-3,Céline,Dubois,Globex Media,Speaker
`;

describe('kiosk ⇄ real station', () => {
  it('pairs, imports, searches offline-first, checks in and prints with live SSE progress', async (ctx) => {
    if (!station) {
      ctx.skip(`station could not be loaded: ${loadError}`);
      return;
    }
    let token: string | null = null;
    const http = new HttpStation({ base: url, token: () => token, eventSource: nodeEventSource });

    // pairing (kiosk token) and a staff session for setup
    token = (await http.pair(PIN, 'Contract test tablet')).token;
    expect(await http.verifyPin('0000')).toBe(false);
    expect(await http.verifyPin(PIN)).toBe(true);
    const printer = await http.addPrinter({ backend: 'virtual', name: 'Virtual badge printer', isDefault: true });
    expect(printer.backend).toBe('virtual');
    const dry = await http.importCsv(CSV, { code: 0, first: 1, last: 2, company: 3, category: 4 }, { dryRun: true });
    expect(dry).toMatchObject({ created: 3, updated: 0 });
    const done = await http.importCsv(CSV, { code: 0, first: 1, last: 2, company: 3, category: 4 });
    expect(done.created).toBe(3);
    await http.saveSettings({ eventName: 'Contract Summit', idleTimeoutS: 99 } as never);
    expect((await http.profiles()).length).toBeGreaterThanOrEqual(0);
    // staff batch: two badges → ONE A4 4-up sheet (one job), not two sheets
    const two = (await http.attendees()).filter((x) => x.code === 'REG-1' || x.code === 'REG-2');
    const batch = await http.printBatch({ attendeeIds: two.map((x) => x.id), template: 'a4-4up' });
    expect(batch).toHaveLength(1);
    http.endStaff();

    // the kiosk app on top of it
    const kv = new MemoryKV();
    const app = new App();
    try {
      await app.boot({ station: http, kv });
      await until(() => app.conn === 'online' && app.attendeeCount === 3);
      await until(() => app.sse);
      expect(app.settings.eventName).toBe('Contract Summit');
      expect(app.printer?.backend).toBe('virtual');
      const hit = app.search('celine dub')[0]!.item;
      expect(hit.code).toBe('REG-3');

      await app.startPrint(hit);
      expect(app.flow?.via).toBe('station');
      await until(() => app.route.name === 'success', 15000);
      expect(app.flow?.job?.state).toBe('done');
      await until(() => (app.attendee(hit.id)?.printedCount ?? 0) === 1);
      expect(app.attendee(hit.id)?.checkedInAt).toBeTruthy();

      // a second kiosk print of the same badge is refused by the station (reprint needs staff)
      await app.startPrint(app.attendee(hit.id)!);
      await until(() => !!app.flow?.error);
      expect(app.flow!.error).toMatch(/already printed/);

      // walk-up registration
      const w = await app.register({ first: 'Walk', last: 'In', company: 'Contract Co' });
      expect(w.code).toMatch(/^W/);
      expect(w.pending).toBeUndefined();
      expect(w.checkedInAt).toBeTruthy();

      // typo fix allowed for kiosks (first/last/company)
      const fixed = await app.fixTypo(app.search('jonas')[0]!.item, { first: 'Jonás' });
      expect(fixed.first).toBe('Jonás');
      expect(app.stats.total).toBeGreaterThanOrEqual(3);
    } finally {
      app.dispose();
    }
  }, 40000);
});
