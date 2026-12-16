/** Orbit hub link: pairing flow + WebSocket helper protocol (helper.status / helper.request / helper.response). */
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type WebSocket, WebSocketServer } from 'ws';
import { pairWithHub } from '../src/hub.ts';
import { PORTS, startStation, type TestStation, tempDir, testConfig, waitFor } from './helpers.ts';

/** Minimal fake Orbit hub: pairing endpoints + /ws?token=. */
class FakeHub {
  server!: Server;
  wss!: WebSocketServer;
  pairBodies: unknown[] = [];
  messages: any[] = [];
  sockets: WebSocket[] = [];
  tokens: string[] = [];

  async start(port: number): Promise<this> {
    this.server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      this.pairBodies.push({ path: req.url, body });
      res.setHeader('content-type', 'application/json');
      res.setHeader('connection', 'close');
      if (req.url === '/api/pair/start') return res.end(JSON.stringify({ pairingId: 'pair_1', expiresAt: new Date(Date.now() + 300_000).toISOString() }));
      if (req.url === '/api/pair/complete') {
        if (body.code !== '123456') {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'wrong code' }));
        }
        return res.end(JSON.stringify({ deviceToken: 'dev_tok_1', device: { id: 'dev_1', name: body.name ?? 'Badge Station' }, user: { id: 'u1' } }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
    this.wss = new WebSocketServer({ server: this.server, path: '/ws' });
    this.wss.on('connection', (ws, req) => {
      const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? '';
      this.tokens.push(token);
      if (token !== 'dev_tok_1') return ws.close(4401, 'bad token');
      this.sockets.push(ws);
      ws.on('message', (d) => this.messages.push(JSON.parse(String(d))));
    });
    await new Promise<void>((r) => this.server.listen(port, '127.0.0.1', () => r()));
    return this;
  }

  send(msg: unknown) {
    for (const s of this.sockets) s.send(JSON.stringify(msg));
  }

  close(): Promise<void> {
    for (const s of this.wss.clients) s.terminate();
    return new Promise((r) => {
      this.wss.close();
      this.server.close(() => r());
      this.server.closeAllConnections();
    });
  }
}

const HUB = `http://127.0.0.1:${PORTS.hub}`;

describe('hub pairing', () => {
  let hub: FakeHub;
  beforeEach(async () => {
    hub = await new FakeHub().start(PORTS.hub);
  });
  afterEach(async () => {
    await hub.close();
  });

  it('pairs as a helper device with platform badge-station', async () => {
    const r = await pairWithHub({ hubUrl: HUB + '/', name: 'Hall A badges', promptCode: async () => ' 123456 ' });
    expect(r).toEqual({ deviceToken: 'dev_tok_1', device: { id: 'dev_1', name: 'Badge Station' } });
    expect(hub.pairBodies[0]).toEqual({ path: '/api/pair/start', body: { name: 'Hall A badges', kind: 'helper', platform: 'badge-station' } });
    expect(hub.pairBodies[1]).toEqual({ path: '/api/pair/complete', body: { pairingId: 'pair_1', code: '123456' } });
  });

  it('reports a wrong code and rejects non-numeric input before calling the hub', async () => {
    await expect(pairWithHub({ hubUrl: HUB, name: 'x', promptCode: async () => '000000' })).rejects.toThrow(/wrong code/);
    await expect(pairWithHub({ hubUrl: HUB, name: 'x', promptCode: async () => 'abc' })).rejects.toThrow(/6-digit/);
  });
});

describe('hub link (WebSocket)', () => {
  let hub: FakeHub;
  let t: TestStation;
  let td: ReturnType<typeof tempDir>;
  beforeEach(async () => {
    hub = await new FakeHub().start(PORTS.hub);
    td = tempDir();
    // a paired station: token stored by `station pair-hub`
    const first = await startStation({ dir: td.dir, background: false });
    first.station.settings.setRaw('hubToken', 'dev_tok_1');
    await first.close();
    t = await startStation({ dir: td.dir, config: testConfig(td.dir, { hubUrl: HUB, name: 'Hall A' }), hubIntervalMs: 200 });
  });
  afterEach(async () => {
    await t.close();
    await hub.close();
    td.cleanup();
  });

  it('sends helper.status with the badge-station role and capabilities, periodically', async () => {
    await waitFor(() => hub.messages.filter((m) => m.t === 'helper.status').length >= 2, 5000);
    const st = hub.messages.find((m) => m.t === 'helper.status');
    expect(hub.tokens).toEqual(['dev_tok_1']);
    expect(st.capabilities).toEqual(['badge-print', 'status']);
    expect(st.status).toMatchObject({ role: 'badge-station', name: 'Hall A', attendees: 0, checkedIn: 0, printed: 0, queue: 0 });
    expect(typeof st.status.printer).toBe('string');
    for (const v of Object.values(st.status)) expect(['string', 'number', 'boolean']).toContain(typeof v);
    expect((await t.req('GET', '/api/hub', { token: t.staff })).body).toMatchObject({ configured: true, connected: true });
  });

  it('answers helper.request status and notify; refuses other actions', async () => {
    await waitFor(() => hub.sockets.length === 1 && hub.messages.length > 0, 5000);
    await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Ann', last: 'Lee' } });
    const notices: unknown[] = [];
    t.station.bus.on((e) => {
      if (e.type === 'notice') notices.push(e.data);
    });
    hub.send({ t: 'helper.request', requestId: 'r1', action: 'status', args: {} });
    hub.send({ t: 'helper.request', requestId: 'r2', action: 'notify', args: { title: 'Doors open', body: 'Hall A in 5 min' } });
    hub.send({ t: 'helper.request', requestId: 'r3', action: 'shell', args: { cmd: 'rm -rf /' } });
    await waitFor(() => ['r1', 'r2', 'r3'].every((id) => hub.messages.some((m) => m.t === 'helper.response' && m.requestId === id)), 5000);
    const res = (id: string) => hub.messages.find((m) => m.t === 'helper.response' && m.requestId === id);
    expect(res('r1')).toMatchObject({ ok: true, result: { role: 'badge-station', attendees: 1, checkedIn: 1 } });
    expect(res('r2')).toMatchObject({ ok: true, result: { shown: true } });
    expect(res('r3')).toMatchObject({ ok: false, error: expect.stringMatching(/does not support/) });
    expect(notices).toEqual([expect.objectContaining({ title: 'Doors open', body: 'Hall A in 5 min' })]);
  });
});
