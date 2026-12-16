import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CollectionName, Collections, ID, Notice } from '../../shared/protocol.ts';
import type { Config, HubContext } from '../src/context.ts';
import { GoogleAuth } from '../src/integrations/google.ts';
import { IntegrationError, redact, requestWithRetry, type FetchLike, type HttpDeps } from '../src/integrations/http.ts';
import { createIntegrationsWith } from '../src/integrations/index.ts';
import { phonesMatch, toE164 } from '../src/integrations/linking.ts';
import { buildRfc2822, encodeHeader, extractPlainText, fromBase64url } from '../src/integrations/mime.ts';
import { GRAPH_API_VERSION, verifySignature } from '../src/integrations/whatsapp.ts';

// ───────────────────────────── fakes ─────────────────────────────

let seq = 0;

interface Fake extends HubContext {
  clock: { now: Date };
  notices: Notice[];
  logs: string[];
}

function fakeCtx(config: Partial<Config> = {}): Fake {
  const data = new Map<CollectionName, Map<ID, Record<string, unknown>>>();
  const kv = new Map<string, unknown>();
  const coll = (c: CollectionName) => {
    let m = data.get(c);
    if (!m) data.set(c, (m = new Map()));
    return m;
  };
  const clock = { now: new Date('2026-12-16T06:30:00Z') };
  const notices: Notice[] = [];
  const logs: string[] = [];
  const clone = <T>(x: T): T => structuredClone(x);
  const ctx: Fake = {
    clock,
    notices,
    logs,
    config: {
      port: 0,
      dataDir: '/tmp/x',
      publicUrl: 'https://orbit.example.com',
      timezone: 'Asia/Kolkata',
      model: 'claude-opus-5-5',
      setupSecret: 's',
      ...config,
    },
    store: {
      list(c, filter) {
        const items = [...coll(c).values()].map(clone) as unknown as Collections[typeof c][];
        if (!filter) return items;
        return items.filter((it) =>
          Object.entries(filter).every(([k, v]) => v === undefined || (it as unknown as Record<string, unknown>)[k] === v),
        );
      },
      get(c, id) {
        const v = coll(c).get(id);
        return v ? (clone(v) as unknown as Collections[typeof c]) : undefined;
      },
      put(c, item) {
        const id = (item as { id?: ID }).id ?? `I${String(++seq).padStart(5, '0')}`;
        const stored = { ...clone(item), id } as Record<string, unknown>;
        coll(c).set(id, stored);
        return clone(stored) as unknown as Collections[typeof c];
      },
      patch(c, id, patch) {
        const cur = coll(c).get(id);
        if (!cur) return undefined;
        const next = { ...cur, ...clone(patch), id };
        coll(c).set(id, next);
        return clone(next) as unknown as Collections[typeof c];
      },
      remove(c, id) {
        return coll(c).delete(id);
      },
      kv: {
        get: <T>(k: string) => kv.get(k) as T | undefined,
        set: <T>(k: string, v: T) => void kv.set(k, structuredClone(v)),
      },
    },
    bus: { commandDelta() {}, commandStep() {}, setCommandState() {}, sessionLog() {} },
    approvals: {
      request() {
        throw new Error('not used');
      },
      registerExecutor() {},
    },
    notify: {
      notice(n) {
        const full: Notice = { ...n, id: `N${++seq}`, createdAt: clock.now.toISOString(), read: false };
        notices.push(full);
        return full;
      },
    },
    helpers: { request: async () => undefined, onlineHelpers: () => [] },
    log: {
      info: (m, e) => void logs.push(`INFO ${m} ${e === undefined ? '' : String(e)}`),
      warn: (m, e) => void logs.push(`WARN ${m} ${e === undefined ? '' : String(e)}`),
      error: (m, e) => void logs.push(`ERROR ${m} ${e === undefined ? '' : String(e)}`),
    },
    now: () => new Date(clock.now),
    integrations: {},
  };
  return ctx;
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

type Responder = (call: Call) => Response | Promise<Response>;

function mockFetch(responder: Responder): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (input, init) => {
    const call: Call = {
      url: String(input),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : undefined,
    };
    calls.push(call);
    return responder(call);
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const noSleep = async () => {};

const WA: NonNullable<Config['whatsapp']> = {
  token: 'EAAGtestwhatsapptoken1234567890abcdef',
  phoneNumberId: '1098765',
  verifyToken: 'verify-me-please',
  appSecret: 'app-secret-xyz',
};

const GOOGLE: NonNullable<Config['google']> = {
  clientId: 'cid.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-supersecret',
  refreshToken: '1//0refresh-token-value-abcdefghijklmnop',
};

function sign(body: string, secret = WA.appSecret!): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

function waPayload(messages: unknown[], statuses: unknown[] = [], contacts: unknown[] = []) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550001111', phone_number_id: WA.phoneNumberId },
              contacts,
              messages,
              statuses,
            },
          },
        ],
      },
    ],
  };
}

async function appWith(integ: ReturnType<typeof createIntegrationsWith>) {
  const app = Fastify({ logger: false });
  await app.register(async (scope) => {
    await integ.routes(scope);
  });
  // A normal JSON route outside the webhook scope must keep the default JSON parser.
  app.post('/api/echo', async (req) => ({ got: req.body }));
  await app.ready();
  return app;
}

afterEach(() => {
  vi.useRealTimers();
});

// ───────────────────────────── WhatsApp webhook ─────────────────────────────

describe('WhatsApp webhook', () => {
  it('answers the Meta verification challenge only with the right verify token', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const app = await appWith(createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep }));
    const ok = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me-please&hub.challenge=12345',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('12345');
    const bad = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=12345',
    });
    expect(bad.statusCode).toBe(403);
    const wrongMode = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=unsubscribe&hub.verify_token=verify-me-please&hub.challenge=1',
    });
    expect(wrongMode.statusCode).toBe(403);
    await app.close();
  });

  it('accepts correctly signed payloads and rejects bad / missing signatures', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const integ = createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep });
    const app = await appWith(integ);
    const msg = { from: '919876543210', id: 'wamid.A1', timestamp: '1765866000', type: 'text', text: { body: 'Hello' } };
    // Exact bytes matter: odd spacing would break a re-serialised body.
    const raw = JSON.stringify(waPayload([msg]), null, 1);

    const noSig = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload: raw, headers: { 'content-type': 'application/json' } });
    expect(noSig.statusCode).toBe(401);
    const badSig = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload: raw,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw, 'wrong-secret') },
    });
    expect(badSig.statusCode).toBe(401);
    expect(ctx.store.list('inbox')).toHaveLength(0);

    const good = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload: raw,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw) },
    });
    expect(good.statusCode).toBe(200);
    expect(ctx.store.list('inbox')).toHaveLength(1);

    // Other routes still parse JSON normally.
    const echo = await app.inject({ method: 'POST', url: '/api/echo', payload: { a: 1 } });
    expect(echo.json()).toEqual({ got: { a: 1 } });
    await app.close();
  });

  it('refuses webhook POSTs when no app secret is configured (forged vendor messages)', async () => {
    const ctx = fakeCtx({ whatsapp: { ...WA, appSecret: undefined } });
    const app = await appWith(createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep }));
    const raw = JSON.stringify(waPayload([{ from: '15551234567', id: 'w1', type: 'text', text: { body: 'hi' } }]));
    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload: raw, headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(503);
    expect(ctx.store.list('inbox')).toHaveLength(0);
    expect(ctx.logs.some((l) => l.includes('refusing webhook POSTs'))).toBe(true);
    await app.close();
  });

  it('accepts unsigned webhooks only with the explicit dev flag (and warns once)', async () => {
    const ctx = fakeCtx({ whatsapp: { ...WA, appSecret: undefined, allowUnsigned: true } });
    const app = await appWith(createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep }));
    const raw = JSON.stringify(waPayload([{ from: '15551234567', id: 'w1', type: 'text', text: { body: 'hi' } }]));
    const res = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload: raw, headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(200);
    expect(ctx.logs.some((l) => l.includes('NOT verified'))).toBe(true);
    await app.close();
  });

  it('verifySignature is strict about format', () => {
    const body = Buffer.from('{"x":1}');
    expect(verifySignature(body, sign('{"x":1}'), WA.appSecret!)).toBe(true);
    expect(verifySignature(body, sign('{"x":1}').replace('sha256=', ''), WA.appSecret!)).toBe(false);
    expect(verifySignature(body, 'sha256=zz', WA.appSecret!)).toBe(false);
    expect(verifySignature(body, undefined, WA.appSecret!)).toBe(false);
  });
});

describe('WhatsApp inbound parsing and linking', () => {
  function seed(ctx: Fake) {
    const rose = ctx.store.put('vendors', { name: 'Rose Florist', category: 'florist', phone: '+91 98765 43210', updatedAt: '' });
    const dj = ctx.store.put('vendors', { name: 'DJ Max', category: 'sound', phone: '09812345678', updatedAt: '' });
    const ev = (title: string, startsAt: string, vendorIds: ID[], status: 'confirmed' | 'done' = 'confirmed') =>
      ctx.store.put('events', { title, client: 'C', startsAt, status, vendorIds, issues: [], updatedAt: '' });
    const sangeet = ev('Sharma Sangeet', '2026-12-20T13:00:00Z', [rose.id, dj.id]);
    ev('Old gig', '2026-10-01T13:00:00Z', [rose.id], 'done');
    ev('Mehta Reception', '2026-12-28T13:00:00Z', [dj.id]);
    return { rose, dj, sangeet };
  }

  it('stores text + media captions, links vendor and its sole upcoming event, calls onInbound, dedups', () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { rose, dj, sangeet } = seed(ctx);
    const integ = createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep });
    const inbound: ID[] = [];
    integ.onInbound((id) => inbound.push(id));

    const payload = waPayload(
      [
        { from: '919876543210', id: 'wamid.T1', timestamp: '1765866000', type: 'text', text: { body: 'Flowers arrive at 4' } },
        { from: '919812345678', id: 'wamid.I1', timestamp: '1765866060', type: 'image', image: { id: 'm', caption: 'Stage mockup' } },
        { from: '15550009999', id: 'wamid.D1', type: 'document', document: { filename: 'quote.pdf', caption: 'Our quote' } },
        { from: '15550009999', id: 'wamid.R1', type: 'reaction', reaction: { emoji: '👍' } },
      ],
      [],
      [{ wa_id: '15550009999', profile: { name: 'New Caterer' } }],
    );
    const created = integ.whatsapp!.handleWebhook(payload);
    expect(created).toHaveLength(3);
    expect(inbound).toEqual(created);

    const [t1, i1, d1] = created.map((id) => ctx.store.get('inbox', id)!);
    expect(t1).toMatchObject({
      channel: 'whatsapp',
      direction: 'in',
      from: '+919876543210',
      threadKey: '+919876543210',
      body: 'Flowers arrive at 4',
      vendorId: rose.id,
      eventId: sangeet.id, // the "done" event is ignored
      externalId: 'wamid.T1',
      read: false,
      receivedAt: new Date(1765866000 * 1000).toISOString(),
    });
    // DJ Max is on two upcoming events → vendor linked, event left for triage.
    expect(i1).toMatchObject({ body: '[image] Stage mockup', vendorId: dj.id });
    expect(i1.eventId).toBeUndefined();
    expect(d1).toMatchObject({ body: '[document: quote.pdf] Our quote', subject: 'New Caterer' });
    expect(d1.vendorId).toBeUndefined();

    // Meta retries the same delivery → no duplicates, no extra triage.
    expect(integ.whatsapp!.handleWebhook(payload)).toEqual([]);
    expect(ctx.store.list('inbox')).toHaveLength(3);
    expect(inbound).toHaveLength(3);
  });

  it('ignores payloads for another phone number id and non-WhatsApp objects', () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const integ = createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch, sleep: noSleep });
    const p = waPayload([{ from: '15550001', id: 'x', type: 'text', text: { body: 'hi' } }]);
    (p.entry[0].changes[0].value.metadata as { phone_number_id: string }).phone_number_id = 'other';
    expect(integ.whatsapp!.handleWebhook(p)).toEqual([]);
    expect(integ.whatsapp!.handleWebhook({ object: 'page', entry: [] })).toEqual([]);
  });

  it('phone normalisation matches local and international forms', () => {
    expect(toE164('+91 98765-43210')).toBe('+919876543210');
    expect(toE164('0091 9876543210')).toBe('+919876543210');
    expect(toE164('919876543210')).toBe('+919876543210');
    expect(phonesMatch('09876543210', '+919876543210')).toBe(true);
    expect(phonesMatch('9876543210', '919876543210')).toBe(true);
    expect(phonesMatch('+14155550100', '+919876543210')).toBe(false);
    expect(phonesMatch('+15550100', '+445550100')).toBe(false);
    expect(phonesMatch('12345', '912345')).toBe(false);
  });
});

// ───────────────────────────── WhatsApp send ─────────────────────────────

describe('WhatsApp send', () => {
  it('posts the Cloud API text payload to the pinned Graph version', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { fetch, calls } = mockFetch(() => json(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.OUT1' }] }));
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const res = await integ.registry.whatsapp!.send('+91 98765 43210', 'See you at 4 https://maps.example/x');
    expect(res).toEqual({ messageId: 'wamid.OUT1' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://graph.facebook.com/${GRAPH_API_VERSION}/1098765/messages`);
    expect(GRAPH_API_VERSION).toBe('v21.0');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.authorization).toBe(`Bearer ${WA.token}`);
    expect(JSON.parse(calls[0].body!)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'text',
      text: { preview_url: true, body: 'See you at 4 https://maps.example/x' },
    });
  });

  it('sends templates with body parameters', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { fetch, calls } = mockFetch(() => json(200, { messages: [{ id: 'wamid.T' }] }));
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    await integ.registry.whatsapp!.sendTemplate!('919876543210', 'vendor_followup', 'en_US', ['Rose', 'Sangeet']);
    expect(JSON.parse(calls[0].body!)).toMatchObject({
      to: '919876543210',
      type: 'template',
      template: {
        name: 'vendor_followup',
        language: { code: 'en_US' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Rose' }, { type: 'text', text: 'Sangeet' }] }],
      },
    });
  });

  it('surfaces the 24-hour window error clearly and without the token', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { fetch } = mockFetch(() =>
      json(400, {
        error: {
          message: `(#131047) Re-engagement message token=${WA.token}`,
          type: 'OAuthException',
          code: 131047,
          error_data: { details: 'Message failed to send because more than 24 hours have passed since the customer last replied to this number.' },
        },
      }),
    );
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const err = await integ.registry.whatsapp!.send('919876543210', 'hi').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IntegrationError);
    const msg = (err as Error).message;
    expect(msg).toContain('131047');
    expect(msg).toContain('24 hours');
    expect(msg).toContain('template');
    expect(msg).not.toContain(WA.token);
  });

  it('rejects empty, oversize and malformed recipients before calling the API', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { fetch, calls } = mockFetch(() => json(200, {}));
    const wa = createIntegrationsWith(ctx, { fetch, sleep: noSleep }).registry.whatsapp!;
    await expect(wa.send('919876543210', '  ')).rejects.toThrow(/empty/);
    await expect(wa.send('919876543210', 'x'.repeat(5000))).rejects.toThrow(/4096/);
    await expect(wa.send('123', 'hi')).rejects.toThrow(/valid WhatsApp number/);
    expect(calls).toHaveLength(0);
  });

  it('applies status callbacks to the outbound inbox row the executor recorded', async () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const { fetch } = mockFetch(() => json(200, { messages: [{ id: 'wamid.OUT9' }] }));
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    await integ.registry.whatsapp!.send('+919876543210', 'Confirmed for 4pm');
    // What the approval executor does right after send() resolves:
    const row = ctx.store.put('inbox', {
      channel: 'whatsapp',
      direction: 'out',
      from: 'Orbit',
      to: '+919876543210',
      body: 'Confirmed for 4pm',
      threadKey: '+919876543210',
      read: true,
      receivedAt: ctx.now().toISOString(),
    });
    const status = (s: string, extra: Record<string, unknown> = {}) =>
      integ.whatsapp!.handleWebhook(waPayload([], [{ id: 'wamid.OUT9', status: s, recipient_id: '919876543210', ...extra }]));

    status('delivered');
    expect(ctx.store.get('inbox', row.id)).toMatchObject({ delivery: 'delivered', externalId: 'wamid.OUT9' });
    status('read');
    status('sent'); // late, out-of-order: must not downgrade
    expect(ctx.store.get('inbox', row.id)!.delivery).toBe('read');
    status('failed', { errors: [{ code: 131047, title: 'Re-engagement message' }] });
    const failed = ctx.store.get('inbox', row.id)!;
    expect(failed.delivery).toBe('failed');
    expect(failed.deliveryError).toContain('Re-engagement message');
    expect(ctx.notices.at(-1)).toMatchObject({ level: 'warn', href: `/inbox/${row.id}` });
  });
});

// ───────────────────────────── HTTP layer ─────────────────────────────

describe('HTTP retries and redaction', () => {
  const deps = (fetch: FetchLike, sleeps: number[] = []): HttpDeps => ({
    fetch,
    sleep: async (ms) => void sleeps.push(ms),
    secrets: () => ['very-secret-token-123'],
  });

  it('retries 429 / 5xx with backoff, honouring Retry-After', async () => {
    let n = 0;
    const { fetch, calls } = mockFetch(() => {
      n++;
      if (n === 1) return json(429, {}, { 'retry-after': '2' });
      if (n === 2) return json(503, {});
      return json(200, { ok: true });
    });
    const sleeps: number[] = [];
    const res = await requestWithRetry(deps(fetch, sleeps), 'https://x.test/a', { service: 'T', method: 'POST', body: { a: 1 } });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(sleeps[0]).toBe(2000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(1000);
  });

  it('gives up after 3 retries and returns the last response', async () => {
    const { fetch, calls } = mockFetch(() => json(429, { error: 'slow down' }));
    const res = await requestWithRetry(deps(fetch), 'https://x.test/a', { service: 'T' });
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(4);
  });

  it('does not retry 4xx, and does not retry network errors on POST', async () => {
    const four = mockFetch(() => json(400, {}));
    await requestWithRetry(deps(four.fetch), 'https://x.test/a', { service: 'T' });
    expect(four.calls).toHaveLength(1);

    let n = 0;
    const flaky: FetchLike = async () => {
      n++;
      throw new TypeError('fetch failed very-secret-token-123');
    };
    const err = await requestWithRetry(deps(flaky), 'https://x.test/a', { service: 'T', method: 'POST' }).catch((e: unknown) => e);
    expect(n).toBe(1);
    expect((err as Error).message).toContain('[redacted]');
    expect((err as Error).message).not.toContain('very-secret-token-123');

    n = 0;
    await requestWithRetry(deps(flaky), 'https://x.test/a', { service: 'T' }).catch(() => undefined);
    expect(n).toBe(4); // GET retries network errors
  });

  it('reports timeouts', async () => {
    const hang: FetchLike = (_u, init) =>
      new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    const err = await requestWithRetry(deps(hang), 'https://x.test/a', { service: 'T', method: 'POST', timeoutMs: 20 }).catch(
      (e: unknown) => e,
    );
    expect((err as Error).message).toMatch(/timed out after 20 ms/);
  });

  it('redacts bearer tokens and Google/Meta token shapes', () => {
    const s = redact('Authorization: Bearer abc.def access_token=ya29.zzz refresh_token":"1//0abcdefghijklmnopqrstuvwxyz EAAG1234567890abcdefghijk');
    expect(s).not.toMatch(/abc\.def|ya29\.zzz|1\/\/0abc|EAAG1234/);
  });
});

// ───────────────────────────── Google ─────────────────────────────

describe('Google OAuth token cache', () => {
  it('refreshes once, caches until near expiry, and dedupes concurrent refreshes', async () => {
    const ctx = fakeCtx();
    let tokenCalls = 0;
    const { fetch, calls } = mockFetch(() => {
      tokenCalls++;
      return json(200, { access_token: `ya29.token${tokenCalls}`, expires_in: 3600, token_type: 'Bearer' });
    });
    const auth = new GoogleAuth(GOOGLE, { fetch, sleep: noSleep, secrets: () => [] }, ctx.now);
    const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()]);
    expect(a).toBe('ya29.token1');
    expect(b).toBe('ya29.token1');
    expect(tokenCalls).toBe(1);
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(calls[0].body);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe(GOOGLE.refreshToken);

    ctx.clock.now = new Date(ctx.clock.now.getTime() + 30 * 60_000);
    expect(await auth.accessToken()).toBe('ya29.token1');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 30 * 60_000); // within the skew of expiry
    expect(await auth.accessToken()).toBe('ya29.token2');
    expect(tokenCalls).toBe(2);
  });

  it('explains invalid_grant without leaking secrets', async () => {
    const ctx = fakeCtx();
    const { fetch } = mockFetch(() => json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }));
    const auth = new GoogleAuth(GOOGLE, { fetch, sleep: noSleep, secrets: () => [GOOGLE.clientSecret, GOOGLE.refreshToken] }, ctx.now);
    const err = (await auth.accessToken().catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/invalid_grant/);
    expect(err.message).toMatch(/google-auth-cli/);
    expect(err.message).not.toContain(GOOGLE.refreshToken);
  });
});

/** Routes a mocked fetch by URL for Google tests. */
function googleFetch(routes: Array<[RegExp, (c: Call) => Response]>) {
  return mockFetch((c) => {
    if (c.url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'ya29.abc', expires_in: 3600 });
    for (const [re, fn] of routes) if (re.test(`${c.method} ${c.url}`)) return fn(c);
    return json(404, { error: { message: `no route for ${c.method} ${c.url}` } });
  });
}

describe('Gmail', () => {
  it('builds an RFC 2822 message with encoded subject and base64 body', () => {
    const raw = buildRfc2822({ to: 'rose@florist.in', subject: 'Sangeet — ফুল', body: 'Hi Rose,\nSee you at 4.\n— Orbit' });
    expect(raw).toContain('To: rose@florist.in\r\n');
    expect(raw).toContain('MIME-Version: 1.0\r\n');
    expect(raw).toContain('Content-Type: text/plain; charset="UTF-8"\r\n');
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/);
    const [head, body] = raw.split('\r\n\r\n');
    expect(head).not.toMatch(/\n(?!\s|[A-Z])/); // no bare header lines
    expect(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8')).toBe('Hi Rose,\r\nSee you at 4.\r\n— Orbit');
    const decoded = encodeHeader('Sangeet — ফুল')
      .split('\r\n ')
      .map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8'))
      .join('');
    expect(decoded).toBe('Sangeet — ফুল');
  });

  it('blocks header injection and invalid addresses', () => {
    const raw = buildRfc2822({ to: 'a@b.co', subject: 'Hi\r\nBcc: evil@x.com', body: 'x' });
    expect(raw).not.toMatch(/\r\nBcc:/);
    expect(() => buildRfc2822({ to: 'not-an-email', subject: 's', body: 'b' })).toThrow(/valid email/);
  });

  it('send posts base64url raw to users.messages.send', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    const { fetch, calls } = googleFetch([[/^POST .*\/messages\/send$/, () => json(200, { id: 'g-1', threadId: 't-1' })]]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const res = await integ.registry.email!.send('rose@florist.in', 'Timing', 'Arrive by 4');
    expect(res).toEqual({ messageId: 'g-1' });
    const send = calls.find((c) => c.url.endsWith('/messages/send'))!;
    expect(send.headers.authorization).toBe('Bearer ya29.abc');
    const { raw } = JSON.parse(send.body!) as { raw: string };
    expect(raw).not.toMatch(/[+/=]/);
    expect(fromBase64url(raw)).toContain('To: rose@florist.in');
  });

  it('search lists then fetches metadata', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    const { fetch, calls } = googleFetch([
      [/^GET .*\/messages\?/, () => json(200, { messages: [{ id: 'm1', threadId: 't1' }] })],
      [
        /^GET .*\/messages\/m1\?format=metadata/,
        () =>
          json(200, {
            id: 'm1',
            snippet: 'Quote attached',
            internalDate: '1765866000000',
            payload: { headers: [{ name: 'From', value: 'Rose <rose@florist.in>' }, { name: 'Subject', value: 'Quote' }, { name: 'Date', value: 'Tue, 16 Dec 2026 10:00:00 +0530' }] },
          }),
      ],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const found = await integ.registry.email!.search('from:rose', 5);
    expect(found).toEqual([{ id: 'm1', from: 'Rose <rose@florist.in>', subject: 'Quote', snippet: 'Quote attached', date: 'Tue, 16 Dec 2026 10:00:00 +0530' }]);
    expect(new URL(calls.find((c) => /messages\?/.test(c.url))!.url).searchParams.get('q')).toBe('from:rose');
  });

  it('retries once with a fresh token on 401', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    let n = 0;
    const { fetch, calls } = googleFetch([
      [/^GET .*\/messages\?/, () => (++n === 1 ? json(401, { error: { message: 'expired' } }) : json(200, { messages: [] }))],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    expect(await integ.registry.email!.search('x')).toEqual([]);
    expect(calls.filter((c) => c.url.includes('oauth2')).length).toBe(2);
  });

  it('poller bootstraps from profile, then ingests new INBOX messages via history, linking vendors', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    const rose = ctx.store.put('vendors', { name: 'Rose', category: 'florist', email: 'Rose@Florist.in', updatedAt: '' });
    const ev = ctx.store.put('events', { title: 'Sangeet', client: 'S', startsAt: '2026-12-20T13:00:00Z', status: 'confirmed', vendorIds: [rose.id], issues: [], updatedAt: '' });
    const full = (id: string, from: string, text: string, date: number, labels = ['INBOX', 'UNREAD']) =>
      json(200, {
        id,
        threadId: `thr-${id}`,
        labelIds: labels,
        snippet: text.slice(0, 20),
        internalDate: String(date),
        payload: {
          mimeType: 'multipart/alternative',
          headers: [{ name: 'From', value: from }, { name: 'Subject', value: `About ${id}` }, { name: 'To', value: 'me@agency.in' }],
          parts: [
            { mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } },
            { mimeType: 'text/html', body: { data: Buffer.from(`<p>${text}</p>`).toString('base64url') } },
          ],
        },
      });
    const { fetch } = googleFetch([
      [/^GET .*\/profile$/, () => json(200, { emailAddress: 'me@agency.in', historyId: '100' })],
      [/^GET .*\/messages\?q=in%3Ainbox\+newer_than%3A1d/, () => json(200, { messages: [{ id: 'a1' }] })],
      [/^GET .*\/messages\/a1\?format=full/, () => full('a1', '"Rose" <rose@florist.in>', 'Flowers confirmed', 1765860000000)],
      [
        /^GET .*\/history\?/,
        (c) => {
          expect(new URL(c.url).searchParams.get('startHistoryId')).toBe('100');
          return json(200, {
            historyId: '120',
            history: [{ messagesAdded: [{ message: { id: 'a2' } }, { message: { id: 'a1' } }] }],
          });
        },
      ],
      [/^GET .*\/messages\/a2\?format=full/, () => full('a2', 'stranger@x.com', 'Are you free in March?', 1765866000000)],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const inbound: ID[] = [];
    integ.onInbound((id) => inbound.push(id));

    const first = await integ.gmail!.pollOnce();
    expect(first).toHaveLength(1);
    expect(ctx.store.get('inbox', first[0])).toMatchObject({
      channel: 'email',
      direction: 'in',
      from: '"Rose" <rose@florist.in>',
      subject: 'About a1',
      body: 'Flowers confirmed',
      threadKey: 'thr-a1',
      vendorId: rose.id,
      eventId: ev.id,
      externalId: 'a1',
      read: false,
    });
    expect(ctx.store.kv.get('google:gmail:cursor')).toEqual({ historyId: '100', lastInternalDate: 1765860000000 });

    const second = await integ.gmail!.pollOnce();
    expect(second).toHaveLength(1); // a1 already seen
    expect(ctx.store.get('inbox', second[0])).toMatchObject({ from: 'stranger@x.com', body: 'Are you free in March?' });
    expect(ctx.store.get('inbox', second[0])!.vendorId).toBeUndefined();
    expect(inbound).toEqual([...first, ...second]);
    expect(ctx.store.kv.get('google:gmail:cursor')).toEqual({ historyId: '120', lastInternalDate: 1765866000000 });
  });

  it('resyncs by date when the history id has expired', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    ctx.store.kv.set('google:gmail:cursor', { historyId: '5', lastInternalDate: 1765800000000 });
    const { fetch, calls } = googleFetch([
      [/^GET .*\/history\?/, () => json(404, { error: { message: 'Requested entity was not found.' } })],
      [/^GET .*\/profile$/, () => json(200, { historyId: '900' })],
      [/^GET .*\/messages\?q=in%3Ainbox\+after%3A1765800000/, () => json(200, { messages: [] })],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    expect(await integ.gmail!.pollOnce()).toEqual([]);
    expect(calls.some((c) => c.url.includes('after%3A1765800000'))).toBe(true);
    expect(ctx.store.kv.get<{ historyId: string }>('google:gmail:cursor')!.historyId).toBe('900');
  });

  it('extracts plain text, falling back to stripped HTML', () => {
    const html = { mimeType: 'text/html', body: { data: Buffer.from('<p>Hello&nbsp;<b>there</b></p><style>x{}</style>').toString('base64url') } };
    expect(extractPlainText(html)).toBe('Hello there');
  });

  it('poller runs on a timer after start() and stops on stop()', async () => {
    vi.useFakeTimers();
    const ctx = fakeCtx({ google: GOOGLE });
    const { fetch, calls } = googleFetch([
      [/^GET .*\/profile$/, () => json(200, { historyId: '1' })],
      [/^GET .*\/messages\?/, () => json(200, {})],
      [/^GET .*\/history\?/, () => json(200, { historyId: '1' })],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep, gmailPollMs: 1000 });
    await integ.start();
    await vi.advanceTimersByTimeAsync(1000);
    const afterFirst = calls.filter((c) => c.url.includes('gmail')).length;
    expect(afterFirst).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.some((c) => c.url.includes('/history?'))).toBe(true);
    await integ.stop();
    const n = calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.length).toBe(n);
  });
});

describe('Google Calendar', () => {
  it('lists single events ordered by start time and maps them', async () => {
    const ctx = fakeCtx({ google: { ...GOOGLE, calendarId: 'team@group.calendar.google.com' } });
    const { fetch, calls } = googleFetch([
      [
        /^GET .*\/events\?/,
        () =>
          json(200, {
            items: [
              { id: 'e1', summary: 'Site visit', start: { dateTime: '2026-12-17T10:00:00+05:30' }, end: { dateTime: '2026-12-17T11:00:00+05:30' }, location: 'Leela' },
              { id: 'e2', status: 'cancelled', start: { dateTime: '2026-12-17T12:00:00+05:30' } },
              { id: 'e3', start: { date: '2026-12-18' }, end: { date: '2026-12-19' } },
            ],
          }),
      ],
    ]);
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const list = await integ.registry.calendar!.list('2026-12-16T00:00:00Z', '2026-12-23T00:00:00Z');
    expect(list).toEqual([
      { id: 'e1', title: 'Site visit', start: '2026-12-17T10:00:00+05:30', end: '2026-12-17T11:00:00+05:30', location: 'Leela' },
      { id: 'e3', title: '(no title)', start: '2026-12-18', end: '2026-12-19', location: undefined },
    ]);
    const u = new URL(calls.find((c) => c.url.includes('/events?'))!.url);
    expect(u.pathname).toBe('/calendar/v3/calendars/team%40group.calendar.google.com/events');
    expect(u.searchParams.get('singleEvents')).toBe('true');
    expect(u.searchParams.get('orderBy')).toBe('startTime');
    expect(u.searchParams.get('timeMin')).toBe('2026-12-16T00:00:00.000Z');
  });

  it('creates timed and all-day events', async () => {
    const ctx = fakeCtx({ google: GOOGLE });
    const { fetch, calls } = googleFetch([[/^POST .*\/calendars\/primary\/events$/, () => json(200, { id: 'new1' })]]);
    const cal = createIntegrationsWith(ctx, { fetch, sleep: noSleep }).registry.calendar!;
    expect(await cal.create({ title: 'Tasting', start: '2026-12-18T15:00:00+05:30', end: '2026-12-18T16:00:00+05:30', location: 'Kitchen' })).toEqual({ id: 'new1' });
    expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({
      summary: 'Tasting',
      location: 'Kitchen',
      start: { dateTime: '2026-12-18T15:00:00+05:30', timeZone: 'Asia/Kolkata' },
      end: { dateTime: '2026-12-18T16:00:00+05:30', timeZone: 'Asia/Kolkata' },
    });
    await cal.create({ title: 'Wedding day', start: '2026-12-20', end: '2026-12-20' });
    expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ start: { date: '2026-12-20' }, end: { date: '2026-12-21' } });
    await expect(cal.create({ title: 'Bad', start: '2026-12-18T16:00:00Z', end: '2026-12-18T15:00:00Z' })).rejects.toThrow(/after its start/);
  });
});

// ───────────────────────────── disabled ─────────────────────────────

describe('Disabled integrations', () => {
  it('reports enabled:false with clear errors and a 404 webhook when nothing is configured', async () => {
    const ctx = fakeCtx();
    const { fetch, calls } = mockFetch(() => json(200, {}));
    const integ = createIntegrationsWith(ctx, { fetch, sleep: noSleep });
    const r = integ.registry;
    expect(r.whatsapp?.enabled).toBe(false);
    expect(r.email?.enabled).toBe(false);
    expect(r.calendar?.enabled).toBe(false);
    await expect(r.whatsapp!.send('+919876543210', 'hi')).rejects.toThrow(/WhatsApp is not configured.*WHATSAPP_TOKEN/);
    await expect(r.email!.send('a@b.co', 's', 'b')).rejects.toThrow(/Gmail is not configured/);
    await expect(r.email!.search('x')).rejects.toThrow(/not configured/);
    await expect(r.calendar!.list('a', 'b')).rejects.toThrow(/Google Calendar is not configured/);
    await expect(r.calendar!.create({ title: 't', start: 'a', end: 'b' })).rejects.toThrow(/not configured/);
    expect(integ.gmail).toBeUndefined();
    await integ.start();
    await integ.stop();
    const app = await appWith(integ);
    expect((await app.inject({ method: 'GET', url: '/webhooks/whatsapp?hub.mode=subscribe' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload: {} })).statusCode).toBe(404);
    await app.close();
    expect(calls).toHaveLength(0);
  });

  it('enables only the configured side', () => {
    const integ = createIntegrationsWith(fakeCtx({ google: GOOGLE }), { fetch: mockFetch(() => json(200, {})).fetch });
    expect(integ.registry.email?.enabled).toBe(true);
    expect(integ.registry.calendar?.enabled).toBe(true);
    expect(integ.registry.whatsapp?.enabled).toBe(false);
  });

  it('warns (once) when inbound arrives before the triage hook is wired', () => {
    const ctx = fakeCtx({ whatsapp: WA });
    const integ = createIntegrationsWith(ctx, { fetch: mockFetch(() => json(200, {})).fetch });
    integ.whatsapp!.handleWebhook(waPayload([{ from: '15551110000', id: 'q1', type: 'text', text: { body: 'a' } }]));
    integ.whatsapp!.handleWebhook(waPayload([{ from: '15551110000', id: 'q2', type: 'text', text: { body: 'b' } }]));
    expect(ctx.logs.filter((l) => l.includes('no triage hook')).length).toBe(1);
    expect(ctx.store.list('inbox')).toHaveLength(2);
  });
});
