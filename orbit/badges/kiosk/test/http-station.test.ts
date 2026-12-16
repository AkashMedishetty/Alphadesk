import { describe, expect, it } from 'vitest';
import { decodeStationEvents, HttpStation, StationError, stationSettingsPatch } from '../src/lib/station.ts';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };
type Handler = (c: Call) => { status?: number; json?: unknown; text?: string } | Promise<never>;

function fakeFetch(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const c: Call = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const path = new URL(url, 'http://x').pathname;
    const h = routes[`${c.method} ${path}`];
    if (!h) return new Response(JSON.stringify({ error: `no route ${c.method} ${path}` }), { status: 404 });
    const r = await h(c);
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

/** `/api/state` exactly as badges/station returns it. */
const STATE = {
  station: { name: 'Hall A', version: '1.0.0', uptimeS: 5, serverTime: '2026-12-16T09:00:00.000Z' },
  role: 'kiosk',
  event: { name: 'Summit', date: '16 Dec', venue: 'Mumbai' },
  config: { defaultTemplate: 'a4-fold', defaultProfileId: 'mp1', autoPrintOnCheckin: false, kioskWalkup: false, renderDpi: 300, hasLogo: true },
  stats: { attendees: 120, checkedIn: 40, printed: 38, walkups: 3, queue: { queued: 1, active: 2, done: 51, failed: 1 } },
  printers: [
    { id: 'pv', name: 'Virtual', backend: 'virtual', isDefault: false, status: null },
    {
      id: 'p1', name: 'Pantum', backend: 'usb-direct', uri: '/dev/usb/lp0', isDefault: true,
      device: { raw: 'MFG:Pantum;CMD:GDI;MDL:BP2310 series;', commandSet: ['GDI'] },
      status: { state: 'idle', summary: 'Ready', acceptingJobs: true, tonerPercent: null, tonerLow: false, mediaEmpty: false, mediaJam: false, doorOpen: false, offline: false, hasError: false, reasons: [], marginsMm: { top: 5, right: 5, bottom: 5, left: 4 } },
    },
  ],
  defaultPrinterId: 'p1',
  templates: [{ id: 'a6-portrait', name: 'A6 portrait', builtin: true }],
  categories: ['Delegate', 'VIP'],
};

describe('HttpStation against the station routes', () => {
  it('state(): event, config, stats, default printer, failed jobs as recent errors', async () => {
    const { f, calls } = fakeFetch({
      'GET /api/state': () => ({ json: STATE }),
      'GET /api/jobs': () => ({ json: [{ id: 'j9', state: 'failed', error: 'Out of paper', attendee: { id: 'a', code: 'A', first: 'Ana', last: 'Rao' }, updatedAt: '2026-12-16T08:59:00Z' }] }),
    });
    const s = new HttpStation({ fetch: f, token: () => 'kiosk-tok', base: 'http://st:7300/' });
    const st = await s.state();
    expect(calls[0]!.headers.authorization).toBe('Bearer kiosk-tok');
    expect(calls[1]!.url).toBe('http://st:7300/api/jobs?state=failed&limit=5');
    expect(st.stationName).toBe('Hall A');
    expect(st.settings).toMatchObject({ eventName: 'Summit', eventDate: '16 Dec', venue: 'Mumbai', defaultTemplate: 'a4-fold', defaultProfileId: 'mp1', walkupEnabled: false });
    expect(st.stats).toMatchObject({ total: 120, checkedIn: 40, printed: 38, prints: 51, queue: 2, failed: 1, walkups: 3 });
    expect(st.stats.recentErrors).toEqual([{ at: '2026-12-16T08:59:00Z', message: 'Ana Rao: Out of paper', jobId: 'j9' }]);
    expect(st.printer).toMatchObject({ id: 'p1', backend: 'usb-direct', state: 'idle', summary: 'Ready', deviceId: 'MFG:Pantum;CMD:GDI;MDL:BP2310 series;', marginsMm: 5 });
    expect(st.printers).toHaveLength(2);
    expect(st.categories).toEqual(['Delegate', 'VIP']);
  });

  it('attendees(): pages through the station (max 500 per request) until total', async () => {
    const all = Array.from({ length: 1203 }, (_, i) => ({ id: `id${i}`, code: `C${i}`, first: 'F', last: String(i), printedCount: 0, checkedInAt: null }));
    const { f, calls } = fakeFetch({
      'GET /api/attendees': (c) => {
        const u = new URL(c.url, 'http://x');
        const off = Number(u.searchParams.get('offset'));
        const lim = Number(u.searchParams.get('limit'));
        return { json: { items: all.slice(off, off + lim), total: all.length, tookMs: 1 } };
      },
    });
    const s = new HttpStation({ fetch: f });
    const list = await s.attendees();
    expect(list).toHaveLength(1203);
    expect(list[1202]).toMatchObject({ id: 'id1202', code: 'C1202', last: '1202' });
    expect(calls.map((c) => new URL(c.url, 'http://x').searchParams.get('offset'))).toEqual(['0', '500', '1000']);
    expect(calls.every((c) => new URL(c.url, 'http://x').searchParams.get('limit') === '500')).toBe(true);
  });

  it('check-in, print with requestId, already-printed reason, walk-up, by-code 404', async () => {
    const { f, calls } = fakeFetch({
      'POST /api/checkin': () => ({ json: { attendee: { id: 'a1', code: 'A', first: 'X', last: 'Y', printedCount: 0, checkedInAt: 'now' }, alreadyCheckedIn: true, checkedInAt: 'now', job: null } }),
      'POST /api/print': (c) =>
        (c.body as { attendeeId: string }).attendeeId === 'printed'
          ? { status: 409, json: { error: 'This badge was already printed — ask staff for a reprint.', code: 'already-printed' } }
          : { status: 202, json: { job: { id: 'j1', state: 'queued', attendeeId: 'a1', attendee: { first: 'X', last: 'Y' } }, duplicate: false } },
      'POST /api/attendees': () => ({ status: 201, json: { attendee: { id: 'w1', code: 'W0001', first: 'Walk', last: 'Up', source: 'walkup', checkedInAt: 'now' }, job: null, checkedIn: true } }),
      'GET /api/attendees/by-code/NOPE': () => ({ status: 404, json: { error: 'attendee not found' } }),
      'GET /api/attendees/by-code/A': () => ({ json: { id: 'a1', code: 'A', first: 'X', last: 'Y' } }),
    });
    const s = new HttpStation({ fetch: f });
    expect(await s.checkin({ code: 'A' })).toMatchObject({ alreadyCheckedIn: true, attendee: { id: 'a1' } });
    expect(calls[0]!.body).toEqual({ code: 'A', print: false });
    const job = await s.print({ attendeeId: 'a1', template: 'a6-portrait', requestId: 'kiosk-r1' });
    expect(job).toMatchObject({ id: 'j1', state: 'queued', attendeeName: 'X Y' });
    expect(calls[1]!.body).toEqual({ attendeeId: 'a1', template: 'a6-portrait', requestId: 'kiosk-r1' });
    const e = (await s.print({ attendeeId: 'printed' }).catch((x) => x)) as StationError;
    expect(e.status).toBe(409);
    expect(e.reason).toBe('already-printed');
    expect(e.offline).toBe(false);
    expect(await s.register({ first: 'Walk', last: 'Up', category: 'Delegate', clientId: 'local-1' })).toMatchObject({ id: 'w1', code: 'W0001' });
    expect(calls[3]!.body).toEqual({ first: 'Walk', last: 'Up', category: 'Delegate', checkIn: true });
    expect(await s.attendeeByCode('NOPE')).toBeNull();
    expect(await s.attendeeByCode('A')).toMatchObject({ id: 'a1' });
  });

  it('PIN: kiosk pairing token, staff session for staff calls, endStaff drops it', async () => {
    const { f, calls } = fakeFetch({
      'POST /api/auth/pin': (c) => {
        const b = c.body as { pin: string; kiosk?: boolean };
        if (b.pin !== '1234') return { status: 401, json: { error: 'Wrong PIN' } };
        return { json: { token: b.kiosk ? 'kiosk-tok' : 'staff-tok', role: b.kiosk ? 'kiosk' : 'staff' } };
      },
      'GET /api/settings': () => ({ json: { eventName: 'Summit', kioskWalkup: true, webhookSecretSet: true } }),
      'POST /api/auth/logout': () => ({ json: { ok: true } }),
    });
    const s = new HttpStation({ fetch: f, token: () => 'kiosk-tok' });
    expect(await s.pair('1234', 'Tab 4')).toEqual({ token: 'kiosk-tok' });
    expect(calls[0]!.body).toEqual({ pin: '1234', kiosk: true, name: 'Tab 4' });
    expect(calls[0]!.headers.authorization).toBeUndefined();
    expect(await s.verifyPin('0000')).toBe(false);
    expect(await s.verifyPin('1234')).toBe(true);
    await s.settings();
    expect(calls.at(-1)!.headers.authorization).toBe('Bearer staff-tok');
    s.endStaff();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.at(-1)!.url).toMatch(/\/api\/auth\/logout$/);
    expect(calls.at(-1)!.headers.authorization).toBe('Bearer staff-tok');
    await s.settings();
    expect(calls.at(-1)!.headers.authorization).toBe('Bearer kiosk-tok');
  });

  it('an expired staff session falls back to the kiosk token once', async () => {
    const { f, calls } = fakeFetch({
      'POST /api/auth/pin': () => ({ json: { token: 'staff-old' } }),
      'GET /api/jobs': (c) => (c.headers.authorization === 'Bearer staff-old' ? { status: 401, json: { error: 'session expired' } } : { json: [] }),
    });
    const s = new HttpStation({ fetch: f, token: () => 'kiosk-tok' });
    await s.verifyPin('1234');
    expect(await s.jobs()).toEqual([]);
    expect(calls.map((c) => c.headers.authorization)).toEqual([undefined, 'Bearer staff-old', 'Bearer kiosk-tok']);
  });

  it('classifies errors: auth, http, network, timeout', async () => {
    const { f } = fakeFetch({
      'GET /api/state': () => ({ status: 401, json: { error: 'pair first' } }),
      'GET /api/jobs': () => ({ status: 503, json: { error: 'busy' } }),
      'POST /api/checkin': () => ({ status: 404, json: { error: 'No attendee with that code.' } }),
    });
    const s = new HttpStation({ fetch: f });
    await expect(s.state()).rejects.toMatchObject({ code: 'auth', status: 401, message: 'pair first' });
    const e503 = await s.jobs().catch((e: StationError) => e);
    expect(e503).toBeInstanceOf(StationError);
    expect((e503 as StationError).offline).toBe(true);
    const e404 = (await s.checkin({ code: 'x' }).catch((e) => e)) as StationError;
    expect(e404.offline).toBe(false);
    expect(e404.message).toBe('No attendee with that code.');

    const down = new HttpStation({ fetch: (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch });
    await expect(down.state()).rejects.toMatchObject({ code: 'network' });

    const slow = new HttpStation({
      timeoutMs: 20,
      fetch: ((_u: string, init: RequestInit) => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch,
    });
    const te = (await slow.state().catch((e) => e)) as StationError;
    expect(te.code).toBe('timeout');
    expect(te.offline).toBe(true);
  });

  it('settings: only station keys are sent (walkupEnabled → kioskWalkup); template carries the designer options', async () => {
    expect(stationSettingsPatch({ eventName: 'X', idleTimeoutS: 45, walkupEnabled: false, printPath: 'usb-direct', reprintPolicy: 'allow' })).toEqual({ eventName: 'X', kioskWalkup: false });
    const { f, calls } = fakeFetch({
      'PUT /api/settings': (c) => ({ json: { eventName: 'X', kioskWalkup: false, ...(c.body as object) } }),
      'PUT /api/templates/custom': (c) => ({ json: c.body }),
      'GET /api/templates/custom': () => ({ json: { id: 'custom', name: 'A6 (custom)', front: [], orbitDesign: { baseId: 'a6-portrait', hidden: ['front:rule'] } } }),
      'GET /api/templates/a6-portrait': () => ({ json: { id: 'a6-portrait', name: 'A6', front: [] } }),
    });
    const s = new HttpStation({ fetch: f });
    const saved = await s.saveSettings({ eventName: 'X', idleTimeoutS: 45, walkupEnabled: false });
    expect(calls[0]!.body).toEqual({ eventName: 'X', kioskWalkup: false });
    expect(saved.walkupEnabled).toBe(false);
    const design = { baseId: 'a6-portrait', hidden: [], fieldMap: {}, fontScale: 1, categoryLabels: {}, outlined: [], backText: 'Wi-Fi', logo: 'data:image/png;base64,AAAA' };
    await s.saveTemplate({ id: 'custom', design, template: { id: 'custom-a6', name: 'A6 (custom)', front: [] } });
    expect(calls[1]!.body).toMatchObject({ id: 'custom', name: 'A6 (custom)', orbitDesign: { ...design, logo: null } });
    expect(calls[2]!.body).toEqual({ logoPng: 'AAAA', backText: 'Wi-Fi' });
    const t = await s.template('custom');
    expect(t?.design).toMatchObject({ hidden: ['front:rule'] });
    expect((t?.template as { orbitDesign?: unknown }).orbitDesign).toBeUndefined();
    expect(await s.template('a6-portrait')).toBeNull(); // no designer options → not a kiosk design
  });

  it('discovery: usb-direct, CUPS queues, USB devices without a queue, mDNS', async () => {
    const { f } = fakeFetch({
      'POST /api/printers/discover': () => ({
        json: {
          cups: {
            available: true,
            queues: [{ queue: 'Pantum_BP2310', uri: 'usb://Pantum/BP2310%20Series?serial=1', usb: true, pantum: true }],
            usbDevices: [
              { cls: 'direct', uri: 'usb://Pantum/BP2310%20Series?serial=1', makeAndModel: 'Pantum BP2310 Series', hasQueue: true, suggestedQueue: 'Pantum_BP2310', setupCommand: 'x' },
              { cls: 'direct', uri: 'usb://Pantum/BP2310%20Series?serial=2', makeAndModel: 'Pantum BP2310 Series', id: { raw: 'MFG:Pantum;CMD:GDI;' }, hasQueue: false, suggestedQueue: 'Pantum_BP2310_2', setupCommand: 'sudo lpadmin -p Pantum_BP2310_2 …' },
            ],
          },
          usbDirect: [{ path: '/dev/usb/lp0', deviceId: 'MFG:Pantum;MDL:BP2310 series;', manufacturer: 'Pantum', model: 'BP2310 series', supported: true }],
          mdns: [{ instance: 'x', name: 'HP M110w', host: 'h', address: '192.168.1.4', port: 631, secure: false, uri: 'ipp://192.168.1.4:631/ipp/print', txt: { ty: 'HP LaserJet M110w' } }],
          configured: [{ id: 'p1', backend: 'cups', queue: 'Pantum_BP2310', uri: null }],
          recommendation: 'Use backend usb-direct with /dev/usb/lp0',
        },
      }),
    });
    const r = await new HttpStation({ fetch: f }).discover();
    expect(r.recommendation).toMatch(/usb-direct/);
    expect(r.found.map((d) => [d.source, d.backend, d.configured ?? false])).toEqual([
      ['usb-direct', 'usb-direct', false],
      ['cups', 'cups', true],
      ['usb', 'cups', false],
      ['mdns', 'ipp', false],
    ]);
    expect(r.found[0]).toMatchObject({ uri: '/dev/usb/lp0', supported: true, name: 'Pantum BP2310 series' });
    expect(r.found[2]).toMatchObject({ deviceUri: 'usb://Pantum/BP2310%20Series?serial=2', deviceId: 'MFG:Pantum;CMD:GDI;', setupCommand: 'sudo lpadmin -p Pantum_BP2310_2 …' });
    expect(r.found[3]).toMatchObject({ makeAndModel: 'HP LaserJet M110w' });
  });

  it('media profiles + CSV import (dry run and real)', async () => {
    const { f, calls } = fakeFetch({
      'POST /api/media-profiles': (c) => ({ status: 201, json: { ...(c.body as object), id: 'mp9', driverErrors: [] } }),
      'PUT /api/media-profiles/mp9': (c) => ({ json: { ...(c.body as object), id: 'mp9' } }),
      'POST /api/attendees/import': (c) =>
        (c.body as { dryRun: boolean }).dryRun
          ? { json: { dryRun: true, total: 5, new: 3, existing: 2, skipped: [{ row: 4, reason: 'no name' }], duplicates: [{ code: 'A' }], warnings: [], preview: [{ code: 'A', first: 'Ana', last: 'Rao', exists: true }] } }
          : { json: { dryRun: false, inserted: 3, updated: 2, unchanged: 0, skipped: [], duplicates: [] } },
    });
    const s = new HttpStation({ fetch: f });
    const base = { id: 'new-1', name: 'A', pageSize: 'A4', driverOptions: {}, offsetXmm: 0, offsetYmm: 0, scalePct: 100, printableMarginMm: 4, bleedSafeMm: 3, copies: 1, orientation: 'portrait' as const };
    const created = await s.saveProfile(base);
    expect(created.id).toBe('mp9');
    expect((calls[0]!.body as { id?: string }).id).toBeUndefined();
    await s.saveProfile({ ...created, name: 'B' });
    expect(calls[1]!.method).toBe('PUT');
    const dry = await s.importCsv('a,b', { first: 0 }, { dryRun: true });
    expect(dry).toMatchObject({ created: 3, updated: 2, skipped: 1, duplicates: 1, errors: ['no name'] });
    expect(dry.preview?.[0]).toMatchObject({ code: 'A', exists: true });
    expect(calls[2]!.body).toEqual({ csv: 'a,b', mapping: { first: 0 }, dryRun: true });
    expect(await s.importCsv('a,b', { first: 0 })).toMatchObject({ created: 3, updated: 2, unchanged: 0, skipped: 0 });
  });
});

describe('SSE event decoding', () => {
  it('hello snapshot, job/printer/attendee records, settings {changed} → refresh, import → refresh', () => {
    const hello = decodeStationEvents('hello', { stats: STATE.stats, printers: STATE.printers, jobs: [{ id: 'j1', state: 'printing' }] });
    expect(hello.map((e) => e.type)).toEqual(['stats', 'printer', 'job']);
    expect(hello[1]).toMatchObject({ printer: { id: 'p1' } });
    expect(decodeStationEvents('job', { id: 'j2', state: 'failed', error: 'Paper jam', message: null })[0]).toMatchObject({ type: 'job', job: { id: 'j2', state: 'failed', error: 'Paper jam' } });
    expect(decodeStationEvents('attendee', { id: 'a', code: 'A', first: 'X', last: 'Y', printedCount: 2 })[0]).toMatchObject({ type: 'attendee', attendee: { printedCount: 2 } });
    expect(decodeStationEvents('settings', { changed: ['eventName'] })).toEqual([{ type: 'refresh', what: 'state' }]);
    expect(decodeStationEvents('import', { source: 'csv', inserted: 3 })).toEqual([{ type: 'refresh', what: 'attendees' }]);
    expect(decodeStationEvents('notice', { message: 'Printer offline', level: 'warn' })).toEqual([{ type: 'notice', message: 'Printer offline', level: 'warn' }]);
    expect(decodeStationEvents('mystery', {})).toEqual([]);
  });
});
