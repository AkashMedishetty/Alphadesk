/**
 * Integration with the agency's on-site software: signed webhooks from a persisted outbox (survives restarts),
 * attendee pull sync (pagination, updated_since, deleted) and print-request pull (idempotent by requestId).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhookSignature, type WebhookPayload } from '../src/webhooks.ts';
import { PORTS, startStation, type TestStation, tempDir, waitFor } from './helpers.ts';

interface Received {
  headers: IncomingMessage['headers'];
  raw: string;
  body: WebhookPayload;
}

/** A stand-in for the agency's software: webhook receiver + the two pull endpoints. */
class MockOnsite {
  server!: Server;
  received: Received[] = [];
  webhookStatus = 200;
  attendeeRequests: URLSearchParams[] = [];
  printRequests: URLSearchParams[] = [];
  auth: string[] = [];
  failPull = false;
  attendees: (q: URLSearchParams) => unknown = () => ({ items: [], server_time: new Date().toISOString() });
  prints: (q: URLSearchParams) => unknown = () => ({ items: [] });

  async start(port: number): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((r) => this.server.listen(port, '127.0.0.1', () => r()));
    return this;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const u = new URL(req.url ?? '/', 'http://x');
    const json = (status: number, v: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify(v));
    };
    if (u.pathname === '/hooks/orbit' && req.method === 'POST') {
      if (this.webhookStatus === 200) this.received.push({ headers: req.headers, raw, body: JSON.parse(raw) as WebhookPayload });
      return json(this.webhookStatus, { ok: this.webhookStatus === 200 });
    }
    this.auth.push(String(req.headers.authorization));
    if (this.failPull) return json(500, { error: 'db down' });
    if (u.pathname === '/orbit/attendees') {
      this.attendeeRequests.push(u.searchParams);
      return json(200, this.attendees(u.searchParams));
    }
    if (u.pathname === '/orbit/print-requests') {
      this.printRequests.push(u.searchParams);
      return json(200, this.prints(u.searchParams));
    }
    json(404, { error: 'not found' });
  }

  close(): Promise<void> {
    return new Promise((r) => {
      this.server.close(() => r());
      this.server.closeAllConnections();
    });
  }
}

describe('webhook signatures', () => {
  it('uses t=<unix>,v1=<hex hmac_sha256(secret, t.body)> and rejects tampering / replay', () => {
    const body = JSON.stringify({ id: 'e1', type: 'checkin' });
    const sig = signWebhook('whsec_test', body, 1_800_000_000);
    expect(sig).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature('whsec_test', sig, body, 300, 1_800_000_100)).toBe(true);
    expect(verifyWebhookSignature('whsec_test', sig, body + ' ', 300, 1_800_000_100)).toBe(false);
    expect(verifyWebhookSignature('other', sig, body, 300, 1_800_000_100)).toBe(false);
    expect(verifyWebhookSignature('whsec_test', sig, body, 300, 1_800_000_301)).toBe(false); // > 5 min skew
    expect(verifyWebhookSignature('whsec_test', undefined, body)).toBe(false);
    expect(verifyWebhookSignature('whsec_test', 't=abc,v1=00', body)).toBe(false);
  });
});

describe('outbound webhooks', () => {
  let onsite: MockOnsite;
  beforeEach(async () => {
    onsite = await new MockOnsite().start(PORTS.webhook);
  });
  afterEach(async () => {
    await onsite.close();
  });

  it('delivers signed check-in / registered / print events the receiver can verify', async () => {
    const t = await startStation();
    try {
      await t.req('PUT', '/api/settings', { token: t.staff, body: { webhookUrl: `http://127.0.0.1:${PORTS.webhook}/hooks/orbit`, stationName: 'Hall A' } });
      const secret = (await t.req('POST', '/api/settings/webhook-secret', { token: t.staff, body: {} })).body.webhookSecret as string;
      expect(secret).toMatch(/^whsec_/);
      // secrets are never echoed in settings
      const s = (await t.req('GET', '/api/settings', { token: t.staff })).body;
      expect(s.webhookSecret).toBeUndefined();
      expect(s.webhookSecretSet).toBe(true);

      const w = await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Ann', last: 'Lee', print: true } });
      await waitFor(() => onsite.received.some((r) => r.body.type === 'print.done'));
      const types = onsite.received.map((r) => r.body.type);
      expect(types).toEqual(expect.arrayContaining(['registered', 'print.queued', 'print.done']));
      for (const r of onsite.received) {
        expect(verifyWebhookSignature(secret, String(r.headers['x-orbit-signature']), r.raw)).toBe(true);
        expect(r.headers['x-orbit-event']).toBe(r.body.type);
        expect(r.headers['x-orbit-delivery']).toBe(r.body.id);
        expect(r.body.station).toBe('Hall A');
      }
      const done = onsite.received.find((r) => r.body.type === 'print.done')!.body;
      expect(done.attendee).toMatchObject({ code: w.body.attendee.code, printedCount: 1 });
      expect(done.job).toMatchObject({ state: 'done', kind: 'badge' });

      await t.req('POST', '/api/checkin', { token: t.kiosk, body: { code: 'NOT-THERE' } });
      const ci = await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Bo', checkIn: false } });
      await t.req('POST', '/api/checkin', { token: t.kiosk, body: { id: ci.body.attendee.id } });
      await t.req('POST', '/api/checkin', { token: t.kiosk, body: { id: ci.body.attendee.id } }); // repeat: no 2nd event
      await waitFor(() => onsite.received.some((r) => r.body.type === 'checkin'));
      await new Promise((r) => setTimeout(r, 300));
      expect(onsite.received.filter((r) => r.body.type === 'checkin')).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  it('keeps undelivered events in the outbox and delivers them after a restart', async () => {
    const td = tempDir();
    try {
      onsite.webhookStatus = 503;
      const t1 = await startStation({ dir: td.dir });
      await t1.req('PUT', '/api/settings', { token: t1.staff, body: { webhookUrl: `http://127.0.0.1:${PORTS.webhook}/hooks/orbit` } });
      await t1.req('POST', '/api/attendees', { token: t1.staff, body: { first: 'Kept', last: 'Event' } });
      await waitFor(() => t1.station.webhooks.stats().lastError === 'HTTP 503');
      expect(t1.station.webhooks.stats()).toMatchObject({ pending: 1, delivered: 0 });
      await t1.close();

      onsite.webhookStatus = 200;
      const t2 = await startStation({ dir: td.dir });
      try {
        await waitFor(() => onsite.received.length === 1, 5000);
        expect(onsite.received[0]!.body).toMatchObject({ type: 'registered', attendee: { first: 'Kept' } });
        await waitFor(() => t2.station.webhooks.stats().delivered === 1);
        expect(t2.station.webhooks.stats().pending).toBe(0);
      } finally {
        await t2.close();
      }
    } finally {
      td.cleanup();
    }
  });
});

describe('pull sync from the on-site software', () => {
  let onsite: MockOnsite;
  let t: TestStation;
  beforeEach(async () => {
    onsite = await new MockOnsite().start(PORTS.source);
    t = await startStation();
    await t.req('PUT', '/api/settings', {
      token: t.staff,
      body: {
        sourceUrl: `http://127.0.0.1:${PORTS.source}/`,
        sourceToken: 'src-secret',
        webhookUrl: `http://127.0.0.1:${PORTS.source}/hooks/orbit`,
        pullIntervalS: 3600,
      },
    });
  });
  afterEach(async () => {
    await t.close();
    await onsite.close();
  });

  it('follows cursors, applies deletes and asks only for changes since the last server_time', async () => {
    const T1 = '2026-12-16T10:00:00.000Z';
    onsite.attendees = (q) => {
      if (q.get('updated_since')) return { items: [{ code: 'S-1', first: 'Sam', last: 'One', company: 'Renamed Co' }], server_time: '2026-12-16T10:05:00.000Z' };
      if (!q.get('cursor')) return { items: [{ code: 'S-1', first: 'Sam', last: 'One', company: 'Acme' }, { code: 'S-2', first: 'Sue', last: 'Two' }], next_cursor: 'page2', server_time: T1 };
      return { items: [{ code: 'S-3', first: 'Sid', last: 'Three' }, { code: 'S-2', deleted: true }], server_time: T1 };
    };
    const r1 = await t.req('POST', '/api/sync/now', { token: t.staff });
    expect(r1.status).toBe(200);
    expect(r1.body.attendees).toMatchObject({ pages: 2, fetched: 4, inserted: 3, deleted: 1 });
    expect(onsite.auth.every((a) => a === 'Bearer src-secret')).toBe(true);
    expect(onsite.attendeeRequests[0]!.get('limit')).toBe('500');
    expect(onsite.attendeeRequests[1]!.get('cursor')).toBe('page2');
    expect((await t.req('GET', '/api/attendees/by-code/S-2', { token: t.kiosk })).status).toBe(404);
    expect((await t.req('GET', '/api/attendees/by-code/S-3', { token: t.kiosk })).status).toBe(200);

    const r2 = await t.req('POST', '/api/sync/now', { token: t.staff });
    expect(onsite.attendeeRequests[2]!.get('updated_since')).toBe(T1);
    expect(r2.body.attendees).toMatchObject({ updated: 1, inserted: 0 });
    expect((await t.req('GET', '/api/attendees/by-code/S-1', { token: t.kiosk })).body.company).toBe('Renamed Co');

    // the source goes down: keep the last good list, report the error
    onsite.failPull = true;
    const r3 = await t.req('POST', '/api/sync/now', { token: t.staff });
    expect(r3.status).toBe(502);
    const status = (await t.req('GET', '/api/sync/status', { token: t.staff })).body;
    expect(status.lastError).toMatch(/HTTP 500/);
    expect((await t.req('GET', '/api/state', { token: t.kiosk })).body.stats.attendees).toBe(2);
  });

  it('pulls print requests, prints each requestId exactly once and acknowledges via webhooks', async () => {
    await t.req('PUT', '/api/settings', { token: t.staff, body: { printRequestsPull: true } });
    onsite.attendees = () => ({ items: [{ code: 'S-1', first: 'Sam', last: 'One' }], server_time: new Date().toISOString() });
    onsite.prints = (q) =>
      q.get('after') === 'p2'
        ? { items: [{ requestId: 'pr-1', code: 'S-1' }], next_cursor: 'p2' } // redelivered: must not print again
        : {
            items: [
              { requestId: 'pr-1', code: 'S-1' },
              { requestId: 'pr-2', attendee: { code: 'S-9', first: 'Nina', last: 'New', category: 'VIP' }, copies: 1 },
              { requestId: 'pr-3', code: 'UNKNOWN' },
            ],
            next_cursor: 'p2',
          };
    const r1 = await t.req('POST', '/api/sync/now', { token: t.staff });
    expect(r1.body.printRequests).toMatchObject({ fetched: 4, queued: 2, duplicates: 1 });
    expect(r1.body.printRequests.errors).toEqual([expect.stringMatching(/^pr-3: no attendee with code UNKNOWN/)]);
    expect(onsite.printRequests.map((q) => q.get('after'))).toEqual([null, 'p2']);
    const r2 = await t.req('POST', '/api/sync/now', { token: t.staff });
    expect(r2.body.printRequests).toMatchObject({ queued: 0, duplicates: 1 });

    await waitFor(() => ['pr-1', 'pr-2'].every((id) => onsite.received.some((r) => r.body.type === 'print.done' && r.body.requestId === id)), 8000);
    const failed = onsite.received.find((r) => r.body.type === 'print.failed');
    expect(failed?.body.requestId).toBe('pr-3');
    const jobs = (await t.req('GET', '/api/jobs?limit=50', { token: t.staff })).body as { requestId: string | null }[];
    expect(jobs.filter((j) => j.requestId === 'pr-1')).toHaveLength(1);
    expect(jobs.filter((j) => j.requestId === 'pr-2')).toHaveLength(1);
    expect((await t.req('GET', '/api/attendees/by-code/S-9', { token: t.kiosk })).body).toMatchObject({ first: 'Nina', printedCount: 1, source: 'sync' });
  });
});
