import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerMsg } from '../../shared/protocol.ts';
import { addUserDevice, bootstrapOwner, makeHub, type TestHub } from './helpers.ts';

const PORT = 8801;
let t: TestHub | undefined;
const sockets: WebSocket[] = [];
afterEach(async () => {
  sockets.forEach((s) => s.terminate());
  sockets.length = 0;
  await t?.close();
  t = undefined;
});

/** Connects and collects every message; `next(pred)` waits for a matching one. */
function connect(token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${encodeURIComponent(token)}`);
  sockets.push(ws);
  ws.on('error', () => {});
  const seen: ServerMsg[] = [];
  const waiters: Array<{ pred: (m: ServerMsg) => boolean; resolve: (m: ServerMsg) => void }> = [];
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as ServerMsg;
    seen.push(m);
    for (const w of [...waiters]) if (w.pred(m)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(m);
    }
  });
  const next = <T extends ServerMsg['t']>(type: T, pred: (m: Extract<ServerMsg, { t: T }>) => boolean = () => true) =>
    new Promise<Extract<ServerMsg, { t: T }>>((resolve, reject) => {
      const match = (m: ServerMsg) => m.t === type && pred(m as Extract<ServerMsg, { t: T }>);
      const found = seen.find(match);
      if (found) return resolve(found as Extract<ServerMsg, { t: T }>);
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), 3000);
      waiters.push({ pred: match, resolve: (m) => (clearTimeout(timer), resolve(m as Extract<ServerMsg, { t: T }>)) });
    });
  const open = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return { ws, seen, next, open, send: (m: unknown) => ws.send(JSON.stringify(m)) };
}

describe('websocket', () => {
  it('rejects bad tokens, sends hello + snapshot, pong, and live upserts', async () => {
    t = await makeHub({ demo: true });
    const owner = await bootstrapOwner(t.hub);
    await t.hub.start({ port: PORT, host: '127.0.0.1', scheduler: false });

    const bad = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=nope`);
    sockets.push(bad);
    bad.on('error', () => {});
    const status = await new Promise<number>((resolve) => bad.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)));
    expect(status).toBe(401);

    const c = connect(owner.token);
    await c.open;
    const hello = await c.next('hello');
    expect(hello).toMatchObject({ userId: owner.userId, deviceId: owner.deviceId, mockAI: true });
    const snap = await c.next('snapshot');
    expect(snap.data.events).toHaveLength(5);
    expect(c.seen[0].t).toBe('hello');

    c.send({ t: 'ping', at: 42 });
    expect(await c.next('pong')).toEqual({ t: 'pong', at: 42 });

    // device shows online
    expect(t.hub.store.get('devices', owner.deviceId)!.online).toBe(true);

    // writes from REST reach the socket
    await t.hub.app.inject({ method: 'POST', url: '/api/vendors', headers: owner.headers, payload: { name: 'New Florist', category: 'florist' } });
    const up = await c.next('upsert', (m) => m.c === 'vendors');
    expect((up.item as { name: string }).name).toBe('New Florist');

    // session log subscription
    const sid = t.hub.store.list('sessions')[0].id;
    c.send({ t: 'subscribe.session', sessionId: sid });
    await new Promise((r) => setTimeout(r, 50));
    t.hub.bus.sessionLog({ sessionId: sid, kind: 'text', text: 'live line' });
    const line = await c.next('session.log');
    expect(line.line).toMatchObject({ sessionId: sid, text: 'live line' });

    c.ws.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(t.hub.store.get('devices', owner.deviceId)!.online).toBe(false);
  });

  it('bridges helper requests, status and clipboard', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const helper = await addUserDevice(t.hub, owner.headers, 'member', 'helper');
    // reassign back to owner is unnecessary: helpers are addressed by device id
    await t.hub.start({ port: PORT, host: '127.0.0.1', scheduler: false });

    const h = connect(helper.token);
    await h.open;
    await h.next('hello');
    // helpers don't get snapshots
    await new Promise((r) => setTimeout(r, 50));
    expect(h.seen.some((m) => m.t === 'snapshot')).toBe(false);
    expect(t.hub.helpers.onlineHelpers()).toEqual([helper.deviceId]);

    // auto-respond to helper requests
    h.ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString()) as ServerMsg;
      if (m.t !== 'helper.request') return;
      if (m.action === 'status') h.send({ t: 'helper.response', requestId: m.requestId, ok: true, result: { battery: 77 } });
      else if (m.action === 'run') h.send({ t: 'helper.response', requestId: m.requestId, ok: true, result: `ran ${m.args.command}` });
      else if (m.action === 'clipboard.set') h.send({ t: 'helper.response', requestId: m.requestId, ok: true });
      else h.send({ t: 'helper.response', requestId: m.requestId, ok: false, error: 'unsupported' });
    });

    const status = await t.hub.app.inject({ method: 'POST', url: `/api/devices/${helper.deviceId}/action`, headers: owner.headers, payload: { action: 'status', args: {} } });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ ok: true, result: { battery: 77 } });
    expect(status.json().requestId).toBeTruthy();

    const unsupported = await t.hub.app.inject({ method: 'POST', url: `/api/devices/${helper.deviceId}/action`, headers: owner.headers, payload: { action: 'remote_desktop', args: {} } });
    expect(unsupported.statusCode).toBe(504);
    expect(unsupported.json().error).toBe('unsupported');

    // run goes through approval, executed by the owner
    const run = await t.hub.app.inject({ method: 'POST', url: `/api/devices/${helper.deviceId}/action`, headers: owner.headers, payload: { action: 'run', args: { command: 'ls' } } });
    const decided = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${run.json().id}/decide`, headers: owner.headers, payload: { decision: 'approve' } });
    expect(decided.json()).toMatchObject({ state: 'executed', result: 'ran ls' });

    // status + clipboard pushed by the helper
    h.send({ t: 'helper.status', status: { battery: 55, charging: true }, capabilities: ['clipboard', 'notify'] });
    h.send({ t: 'helper.clipboard', text: 'copied on mac' });
    await new Promise((r) => setTimeout(r, 100));
    expect(t.hub.store.get('devices', helper.deviceId)).toMatchObject({ online: true, status: { battery: 55, charging: true }, capabilities: ['clipboard', 'notify'] });
    const clip = await t.hub.app.inject({ method: 'GET', url: '/api/clipboard', headers: owner.headers });
    expect(clip.json()).toMatchObject({ text: 'copied on mac', deviceId: helper.deviceId });

    const set = await t.hub.app.inject({ method: 'POST', url: '/api/clipboard', headers: owner.headers, payload: { text: 'from tablet' } });
    expect(set.json()).toMatchObject({ ok: true, sent: [helper.deviceId], failed: [] });

    // disconnect fails pending requests
    const pending = t.hub.helpers.request(helper.deviceId, 'open_url', { url: 'https://example.com' }, 5000);
    h.ws.removeAllListeners('message');
    h.ws.terminate();
    await expect(pending).rejects.toThrow(/disconnected/);
  });
});
