/** REST API: auth, attendees (import, search, walk-up, check-in), v1 integration API, CORS, SSE, static kiosk serving. */
import { decodePng } from '@orbit/badge-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SAMPLE_CSV, startStation, type TestStation, waitFor } from './helpers.ts';

/** Raw GET (no automatic decompression) for header / gzip checks. */
function rawGet(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { headers: { connection: 'close', ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Open an SSE stream and collect events until `until` returns true. */
async function sse(url: string, until: (events: { event: string; data: any }[]) => boolean, timeoutMs = 8000) {
  const ac = new AbortController();
  const res = await fetch(url, { signal: ac.signal, headers: { accept: 'text/event-stream' } });
  const events: { event: string; data: any }[] = [];
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const done = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(frame)?.[1];
          const data = /^data: (.*)$/m.exec(frame)?.[1];
          if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
        }
        if (until(events)) break;
      }
    } catch {
      /* aborted */
    } finally {
      clearTimeout(timer);
      ac.abort();
    }
    return events;
  })();
  return { res, events: done };
}

describe('station REST API', () => {
  let t: TestStation;
  beforeAll(async () => {
    t = await startStation({ configOver: { corsOrigins: ['https://onsite.example.com'] } });
    const dist = join(t.dir, 'kiosk-dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), `<!doctype html><html><head><title>Kiosk</title></head><body>${'<div>kiosk</div>'.repeat(100)}</body></html>`);
    writeFileSync(join(dist, 'assets', 'index-AbCd1234.js'), `console.log(${JSON.stringify('x'.repeat(4000))});`);
    writeFileSync(join(dist, 'sw.js'), 'self.addEventListener("install",()=>{});');
  });
  afterAll(async () => {
    await t.close();
  });

  describe('auth', () => {
    it('rejects missing / bad tokens and wrong roles', async () => {
      expect((await t.req('GET', '/api/health')).status).toBe(200);
      expect((await t.req('GET', '/api/state')).status).toBe(401);
      expect((await t.req('GET', '/api/state', { token: 'sst_nope' })).status).toBe(401);
      expect((await t.req('GET', '/api/state', { token: t.kiosk })).status).toBe(200);
      // kiosk token cannot use staff endpoints
      const s = await t.req('GET', '/api/settings', { token: t.kiosk });
      expect(s.status).toBe(403);
      expect(s.body.error).toMatch(/Staff PIN/);
      expect((await t.req('GET', '/api/settings', { token: t.staff })).status).toBe(200);
      // v1 needs an API key; staff/kiosk tokens are not API keys
      expect((await t.req('GET', '/api/v1/status')).status).toBe(401);
      expect((await t.req('GET', '/api/v1/status', { token: t.kiosk })).status).toBe(403);
      expect((await t.req('GET', '/api/v1/status', { headers: { 'x-api-key': 'obk_wrong' } })).status).toBe(401);
    });

    it('locks out after 5 wrong PINs', async () => {
      // use a distinct client key: the throttle is per IP, so do this through the Auth object directly
      for (let i = 0; i < 5; i++) expect(() => t.station.auth.verifyPinThrottled('0000', 'tablet-x')).toThrow(/Wrong PIN/);
      expect(() => t.station.auth.verifyPinThrottled('2468', 'tablet-x')).toThrow(/Too many wrong PINs/);
      expect((await t.req('POST', '/api/auth/pin', { body: { pin: '1111' } })).status).toBe(401);
    });

    it('creates API keys that are shown once and stored hashed; revoked keys stop working', async () => {
      const k = await t.req('POST', '/api/api-keys', { token: t.staff, body: { name: 'Registration app' } });
      expect(k.status).toBe(201);
      expect(k.body.key).toMatch(/^obk_/);
      const list = await t.req('GET', '/api/api-keys', { token: t.staff });
      expect(list.body).toEqual([expect.objectContaining({ id: k.body.id, name: 'Registration app', prefix: k.body.key.slice(0, 10) })]);
      expect(JSON.stringify(list.body)).not.toContain(k.body.key);
      const row = t.station.db.get<{ key_hash: string }>('SELECT key_hash FROM api_keys WHERE id = ?', k.body.id)!;
      expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect((await t.req('GET', '/api/v1/status', { headers: { 'x-api-key': k.body.key } })).status).toBe(200);
      expect((await t.req('DELETE', `/api/api-keys/${k.body.id}`, { token: t.staff })).status).toBe(200);
      expect((await t.req('GET', '/api/v1/status', { headers: { 'x-api-key': k.body.key } })).status).toBe(401);
    });
  });

  describe('attendees', () => {
    it('previews a CSV import (dry run) with the guessed mapping, then imports and searches', async () => {
      const dry = await t.req('POST', '/api/attendees/import', { token: t.staff, body: { csv: SAMPLE_CSV, dryRun: true } });
      expect(dry.status).toBe(200);
      expect(dry.body).toMatchObject({ dryRun: true, total: 5, new: 5, existing: 0 });
      expect(dry.body.mappingByHeader).toMatchObject({ code: 'Registration No', first: 'First Name', last: 'Last Name', company: 'Company', category: 'Ticket Type' });
      expect(dry.body.preview[1]).toMatchObject({ code: 'REG-002', first: 'José', company: 'Contoso, Ltd', exists: false });
      expect((await t.req('GET', '/api/attendees?q=priya', { token: t.kiosk })).body.total).toBe(0);

      const imp = await t.req('POST', '/api/attendees/import', { token: t.staff, body: { csv: SAMPLE_CSV, mapping: { code: 'Registration No', first: 1, last: 2, company: 3, title: 'Designation', category: 'Ticket Type', email: 6 } } });
      expect(imp.status).toBe(200);
      expect(imp.body).toMatchObject({ dryRun: false, inserted: 5, updated: 0 });
      // re-import is idempotent
      expect((await t.req('POST', '/api/attendees/import', { token: t.staff, body: { csv: SAMPLE_CSV } })).body).toMatchObject({ inserted: 0, unchanged: 5 });

      const s = await t.req('GET', '/api/attendees?q=north', { token: t.kiosk });
      expect(s.body.items.map((a: { code: string }) => a.code).sort()).toEqual(['REG-001', 'REG-004']);
      expect((await t.req('GET', '/api/attendees?q=jose alv', { token: t.kiosk })).body.items[0].code).toBe('REG-002');
      expect((await t.req('GET', '/api/attendees?q=REG-003', { token: t.kiosk })).body.items[0].first).toBe('Anita');
      expect((await t.req('GET', '/api/attendees?category=VIP', { token: t.kiosk })).body.total).toBe(1);
      expect(typeof s.body.tookMs).toBe('number');
      // text/csv body form + bad mapping
      expect((await t.req('POST', '/api/attendees/import?dryRun=1', { token: t.staff, body: SAMPLE_CSV, headers: { 'content-type': 'text/csv' } })).body.dryRun).toBe(true);
      const bad = await t.req('POST', '/api/attendees/import', { token: t.staff, body: { csv: SAMPLE_CSV, mapping: { first: 'Nope' } } });
      expect(bad.status).toBe(400);
      expect((await t.req('POST', '/api/attendees/import', { token: t.kiosk, body: { csv: SAMPLE_CSV } })).status).toBe(403);
    });

    it('check-in is idempotent and reports whether the attendee was already checked in', async () => {
      const c1 = await t.req('POST', '/api/checkin', { token: t.kiosk, body: { code: 'REG-003' } });
      expect(c1.status).toBe(200);
      expect(c1.body).toMatchObject({ alreadyCheckedIn: false, attendee: { code: 'REG-003', first: 'Anita' }, job: null });
      const c2 = await t.req('POST', '/api/checkin', { token: t.kiosk, body: { code: 'reg-003' } });
      expect(c2.body.alreadyCheckedIn).toBe(true);
      expect(c2.body.checkedInAt).toBe(c1.body.checkedInAt);
      expect((await t.req('POST', '/api/checkin', { token: t.kiosk, body: { code: 'NOPE-1' } })).status).toBe(404);
      const state = await t.req('GET', '/api/state', { token: t.kiosk });
      expect(state.body.stats).toMatchObject({ attendees: 5, checkedIn: 1 });
    });

    it('walk-up registration generates a code, checks in, and can print', async () => {
      const w = await t.req('POST', '/api/attendees', { token: t.kiosk, body: { first: 'Walk', last: 'Up', company: 'Acme', code: 'HACK' } });
      expect(w.status).toBe(201);
      expect(w.body.attendee.code).toMatch(/^W/);
      expect(w.body.attendee.code).not.toBe('HACK'); // kiosks cannot choose codes
      expect(w.body.attendee.source).toBe('walkup');
      expect(w.body.checkedIn).toBe(true);
      expect((await t.req('POST', '/api/attendees', { token: t.kiosk, body: { company: 'No name' } })).status).toBe(400);
      const p = await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Print', last: 'Me', print: true } });
      expect(p.body.job.state).toBe('queued');
      await waitFor(async () => (await t.req('GET', `/api/jobs/${p.body.job.id}`, { token: t.kiosk })).body.state === 'done');
      // kiosk may fix typos but not change the category
      const id = w.body.attendee.id;
      expect((await t.req('PATCH', `/api/attendees/${id}`, { token: t.kiosk, body: { first: 'Walker' } })).body.first).toBe('Walker');
      expect((await t.req('PATCH', `/api/attendees/${id}`, { token: t.kiosk, body: { category: 'VIP' } })).status).toBe(403);
    });

    it('renders a PNG preview at the requested dpi', async () => {
      const r = await fetch(`${t.url}/api/preview/REG-001.png?dpi=100&token=${t.kiosk}`, { headers: { connection: 'close' } });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toBe('image/png');
      const png = decodePng(new Uint8Array(await r.arrayBuffer()));
      expect([png.width, png.height]).toEqual([413, 583]); // A6 at 100 dpi
    });
  });

  describe('v1 integration API', () => {
    let key: string;
    beforeAll(async () => {
      key = (await t.req('POST', '/api/api-keys', { token: t.staff, body: { name: 'On-site' } })).body.key;
    });

    it('upserts an inline attendee and prints; the same requestId never prints twice', async () => {
      const body = { requestId: 'req-001', attendee: { code: 'EXT-9', first: 'Mira', last: 'Kapoor', company: 'Globex', category: 'VIP' }, copies: 1 };
      const r1 = await t.req('POST', '/api/v1/print', { headers: { 'x-api-key': key }, body });
      expect(r1.status).toBe(202);
      expect(r1.body).toMatchObject({ duplicate: false, created: true, attendee: { code: 'EXT-9', first: 'Mira' } });
      const r2 = await t.req('POST', '/api/v1/print', { headers: { 'x-api-key': key }, body });
      expect(r2.status).toBe(200);
      expect(r2.body).toMatchObject({ duplicate: true, job: { id: r1.body.job.id } });
      // by code
      const r3 = await t.req('POST', '/api/v1/print', { headers: { 'x-api-key': key }, body: { code: 'REG-001', requestId: 'req-002' } });
      expect(r3.status).toBe(202);
      expect((await t.req('POST', '/api/v1/print', { headers: { 'x-api-key': key }, body: { code: 'MISSING' } })).status).toBe(404);
      expect((await t.req('POST', '/api/v1/print', { headers: { 'x-api-key': key }, body: { code: 'REG-001', copies: 99 } })).status).toBe(400);
      const job = await waitFor(async () => {
        const j = (await t.req('GET', '/api/v1/jobs/req-001', { headers: { 'x-api-key': key } })).body;
        return j.state === 'done' ? j : null;
      });
      expect(job.requestId).toBe('req-001');
      expect((await t.req('GET', '/api/v1/attendees/EXT-9', { headers: { 'x-api-key': key } })).body.printedCount).toBe(1);
    });

    it('bulk upserts and soft-deletes by code', async () => {
      const r = await t.req('POST', '/api/v1/attendees/bulk', {
        headers: { 'x-api-key': key },
        body: { items: [{ code: 'B-1', first: 'Bo' }, { code: 'B-2', first: 'Cy', company: 'Initech' }, { code: 'REG-005', deleted: true }, { first: 'no code' }] },
      });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ inserted: 2, deleted: 1 });
      expect(r.body.errors).toEqual([{ index: 3, error: 'code is required' }]);
      expect((await t.req('GET', '/api/v1/attendees/REG-005', { headers: { 'x-api-key': key } })).status).toBe(404);
      const again = await t.req('POST', '/api/v1/attendees/bulk', { headers: { 'x-api-key': key }, body: [{ code: 'B-1', first: 'Bo' }] });
      expect(again.body).toMatchObject({ inserted: 0, updated: 0, unchanged: 1 });
    });

    it('answers CORS preflight only for allowed origins', async () => {
      const ok = await fetch(`${t.url}/api/v1/print`, {
        method: 'OPTIONS',
        headers: { origin: 'https://onsite.example.com', 'access-control-request-method': 'POST', connection: 'close' },
      });
      expect(ok.status).toBe(204);
      expect(ok.headers.get('access-control-allow-origin')).toBe('https://onsite.example.com');
      expect(ok.headers.get('access-control-allow-headers')).toMatch(/X-Api-Key/);
      const no = await fetch(`${t.url}/api/v1/print`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', connection: 'close' } });
      expect(no.status).toBe(403);
      // settings-managed allowlist
      await t.req('PUT', '/api/settings', { token: t.staff, body: { corsOrigins: ['https://app.agency.test'] } });
      const st = await t.req('GET', '/api/v1/status', { headers: { 'x-api-key': key, origin: 'https://app.agency.test' } });
      expect(st.headers.get('access-control-allow-origin')).toBe('https://app.agency.test');
    });
  });

  describe('realtime', () => {
    it('streams job updates over SSE from queued to done', async () => {
      const a = (await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Sse', last: 'Test' } })).body.attendee;
      const { res, events } = await sse(`${t.url}/api/events?token=${t.kiosk}`, (ev) => ev.some((e) => e.event === 'job' && e.data.state === 'done'));
      expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
      await waitFor(() => t.station.bus.clientCount > 0);
      await t.req('POST', '/api/print', { token: t.staff, body: { attendeeId: a.id } });
      const got = await events;
      expect(got[0]!.event).toBe('hello');
      expect(got[0]!.data).toHaveProperty('stats');
      const states = got.filter((e) => e.event === 'job').map((e) => e.data.state);
      expect(states[0]).toBe('queued');
      expect(states).toContain('rendering');
      expect(states.at(-1)).toBe('done');
      expect((await fetch(`${t.url}/api/events`, { headers: { connection: 'close' } })).status).toBe(401);
    });
  });

  describe('kiosk static files', () => {
    it('serves index with no-cache, hashed assets immutable, gzip when accepted, SPA fallback', async () => {
      const idx = await rawGet(`${t.url}/`, { 'accept-encoding': 'gzip' });
      expect(idx.status).toBe(200);
      expect(idx.headers['cache-control']).toBe('no-cache');
      expect(idx.headers['content-encoding']).toBe('gzip');
      expect(gunzipSync(idx.body).toString()).toContain('<title>Kiosk</title>');
      const asset = await rawGet(`${t.url}/assets/index-AbCd1234.js`);
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(asset.headers['content-type']).toMatch(/javascript/);
      expect(asset.headers['content-encoding']).toBeUndefined();
      expect((await rawGet(`${t.url}/sw.js`)).headers['cache-control']).toBe('no-cache');
      // SPA routes → index.html; missing assets → 404
      const spa = await rawGet(`${t.url}/staff/printers`, { accept: 'text/html' });
      expect(spa.status).toBe(200);
      expect(spa.body.toString()).toContain('<title>Kiosk</title>');
      expect((await rawGet(`${t.url}/assets/missing-12345678.js`)).status).toBe(404);
      // encoded traversal out of the dist dir is refused (plain ../ is normalised by URL parsing into an SPA route)
      const trav = await rawGet(`${t.url}/assets/..%2f..%2fstation.db`);
      expect(trav.status).toBe(404);
      expect((await rawGet(`${t.url}/..%2f..%2f..%2fpackage.json`)).status).toBe(404);
      // ETag revalidation
      const etag = String(asset.headers.etag);
      expect((await rawGet(`${t.url}/assets/index-AbCd1234.js`, { 'if-none-match': etag })).status).toBe(304);
      // fonts for the kiosk's in-browser renderer
      const font = await rawGet(`${t.url}/badge-core/Inter-Regular.ttf`);
      expect(font.status).toBe(200);
      expect(font.headers['content-type']).toBe('font/ttf');
    });

    it('gzips large JSON API responses', async () => {
      const r = await rawGet(`${t.url}/api/attendees?limit=100`, { authorization: `Bearer ${t.kiosk}`, 'accept-encoding': 'gzip, deflate' });
      expect(r.status).toBe(200);
      expect(r.headers['content-encoding']).toBe('gzip');
      expect(JSON.parse(gunzipSync(r.body).toString()).items.length).toBeGreaterThan(3);
    });
  });
});
