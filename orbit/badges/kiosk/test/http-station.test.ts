import { describe, expect, it } from 'vitest';
import { HttpStation, StationError } from '../src/lib/station.ts';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

function fakeFetch(routes: Record<string, (c: Call) => { status?: number; json?: unknown; text?: string } | Promise<never>>) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit = {}) => {
    const c: Call = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const key = `${c.method} ${url.split('?')[0]}`;
    const h = routes[key];
    if (!h) return new Response('not found', { status: 404 });
    const r = await h(c);
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('HttpStation', () => {
  it('sends the bearer token and normalises responses', async () => {
    const { f, calls } = fakeFetch({
      'GET /api/state': () => ({ json: { settings: { event_name: 'Summit' }, stats: { total: 2 }, printer: { id: 'p1', state: 'idle' } } }),
      'GET /api/attendees': () => ({ json: { items: [{ id: 1, code: 'A', first: 'X', last: 'Y', printed_count: 1 }] } }),
      'POST /api/print': (c) => ({ json: { job: { id: 77, state: 'queued', attendee_id: (c.body as { attendeeId: string }).attendeeId } } }),
      'POST /api/checkin': () => ({ json: { attendee: { id: 1, code: 'A' }, alreadyCheckedIn: true } }),
    });
    const s = new HttpStation({ fetch: f, token: () => 'tok', base: 'http://st:7300/' });
    const st = await s.state();
    expect(st.settings.eventName).toBe('Summit');
    expect(st.printer?.id).toBe('p1');
    expect((await s.attendees())[0]).toMatchObject({ id: '1', printedCount: 1 });
    expect(calls[1]!.url).toBe('http://st:7300/api/attendees?limit=50000');
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
    expect(await s.print({ attendeeId: '1', template: 'a6-portrait' })).toMatchObject({ id: '77', state: 'queued', attendeeId: '1' });
    expect(calls[2]!.body).toEqual({ attendeeId: '1', template: 'a6-portrait' });
    expect(await s.checkin({ code: 'A' })).toMatchObject({ alreadyCheckedIn: true });
  });

  it('classifies errors: auth, http, network, timeout', async () => {
    const { f } = fakeFetch({
      'GET /api/state': () => ({ status: 401, json: { error: 'pair first' } }),
      'GET /api/jobs': () => ({ status: 503, json: { error: 'busy' } }),
      'POST /api/checkin': () => ({ status: 404, json: { message: 'Attendee not found' } }),
    });
    const s = new HttpStation({ fetch: f });
    await expect(s.state()).rejects.toMatchObject({ code: 'auth', status: 401, message: 'pair first' });
    const e503 = await s.jobs().catch((e: StationError) => e);
    expect(e503).toBeInstanceOf(StationError);
    expect((e503 as StationError).offline).toBe(true);
    const e404 = (await s.checkin({ code: 'x' }).catch((e) => e)) as StationError;
    expect(e404.offline).toBe(false);
    expect(e404.message).toBe('Attendee not found');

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

  it('verifyPin returns false on 401 and template() returns null on 404', async () => {
    const { f } = fakeFetch({ 'POST /api/pair': (c) => ((c.body as { pin: string }).pin === '1234' ? { json: { token: 't', ok: true } } : { status: 401, json: { error: 'bad pin' } }) });
    const s = new HttpStation({ fetch: f });
    expect(await s.verifyPin('1234')).toBe(true);
    expect(await s.verifyPin('0000')).toBe(false);
    expect(await s.pair('1234', 'tab')).toEqual({ token: 't' });
    expect(await s.template('custom')).toBeNull();
  });

  it('media profiles: POST new, PUT existing; import CSV passes mapping + dryRun', async () => {
    const { f, calls } = fakeFetch({
      'POST /api/media-profiles': (c) => ({ json: { ...(c.body as object), id: 9 } }),
      'PUT /api/media-profiles/9': (c) => ({ json: c.body }),
      'POST /api/attendees/import': () => ({ json: { inserted: 3, updated: 1, skipped: 0 } }),
    });
    const s = new HttpStation({ fetch: f });
    const base = { id: 'new-1', name: 'A', pageSize: 'A4', driverOptions: {}, offsetXmm: 0, offsetYmm: 0, scalePct: 100, printableMarginMm: 4, bleedSafeMm: 3, copies: 1, orientation: 'portrait' as const };
    const created = await s.saveProfile(base);
    expect(created.id).toBe('9');
    expect((calls[0]!.body as { id?: string }).id).toBeUndefined();
    await s.saveProfile({ ...created, name: 'B' });
    expect(calls[1]!.method).toBe('PUT');
    expect(await s.importCsv('a,b', { first: 0 }, { dryRun: true })).toMatchObject({ created: 3, updated: 1 });
    expect(calls[2]!.body).toEqual({ csv: 'a,b', mapping: { first: 0 }, dryRun: true });
  });
});
