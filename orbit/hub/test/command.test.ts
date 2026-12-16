import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapOwner, makeHub, type TestHub } from './helpers.ts';

let t: TestHub | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('POST /api/command', () => {
  it('acks a queued command in < 100ms and runs the orchestrator afterwards', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    // Simulate an orchestrator that does heavy synchronous work before going async.
    t.orch.runImpl = () => {
      const until = Date.now() + 250;
      while (Date.now() < until) {
        /* busy */
      }
    };
    // warm-up (first request compiles schemas/routes)
    await t.hub.app.inject({ method: 'GET', url: '/api/me', headers: owner.headers });

    const started = performance.now();
    const res = await t.hub.app.inject({ method: 'POST', url: '/api/command', headers: owner.headers, payload: { text: 'Remind me to call the florist at 6' } });
    const elapsed = performance.now() - started;
    expect(res.statusCode).toBe(201);
    expect(elapsed).toBeLessThan(100);
    const cmd = res.json();
    expect(cmd).toMatchObject({ state: 'queued', text: 'Remind me to call the florist at 6', userId: owner.userId, deviceId: owner.deviceId, steps: [], answer: '', approvalIds: [] });
    expect(t.orch.runs).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 300));
    expect(t.orch.runs.map((c) => c.id)).toEqual([cmd.id]);
    expect(t.hub.store.get('commands', cmd.id)).toBeTruthy();
  });

  it('validates text and marks the command errored if run throws', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    expect((await t.hub.app.inject({ method: 'POST', url: '/api/command', headers: owner.headers, payload: { text: '   ' } })).statusCode).toBe(400);
    t.orch.runImpl = () => {
      throw new Error('boom');
    };
    const res = await t.hub.app.inject({ method: 'POST', url: '/api/command', headers: owner.headers, payload: { text: 'hi' } });
    await new Promise((r) => setImmediate(r));
    const cmd = t.hub.store.get('commands', res.json().id)!;
    expect(cmd.state).toBe('error');
    expect(cmd.finishedAt).toBeTruthy();
  });

  it('cancel calls the orchestrator and finalises the command', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const res = await t.hub.app.inject({ method: 'POST', url: '/api/command', headers: owner.headers, payload: { text: 'long task' } });
    const id = res.json().id;
    const c = await t.hub.app.inject({ method: 'POST', url: `/api/command/${id}/cancel`, headers: owner.headers });
    expect(c.statusCode).toBe(200);
    expect(c.json().state).toBe('error');
    expect(c.json().steps.at(-1).label).toBe('Cancelled');
    expect(t.orch.cancels).toEqual([id]);
  });
});

describe('collection REST', () => {
  it('CRUD with validation, null clears optional fields, reminders bound to caller', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const h = owner.headers;
    const app = t.hub.app;
    const bad = await app.inject({ method: 'POST', url: '/api/events', headers: h, payload: { title: 'X', client: 'Y', startsAt: 'tomorrow-ish', status: 'planning' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/startsAt/);

    const ev = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: h,
      payload: { title: 'Sangeet', client: 'Mehta', startsAt: '2026-12-20T18:00:00+05:30', status: 'planning', venue: 'Udaipur' },
    });
    expect(ev.statusCode).toBe(201);
    const event = ev.json();
    expect(event.startsAt).toBe('2026-12-20T12:30:00.000Z');

    const patched = await app.inject({ method: 'PATCH', url: `/api/events/${event.id}`, headers: h, payload: { status: 'confirmed', venue: null } });
    expect(patched.json().status).toBe('confirmed');
    expect(patched.json()).not.toHaveProperty('venue');
    const cantClear = await app.inject({ method: 'PATCH', url: `/api/events/${event.id}`, headers: h, payload: { title: null } });
    expect(cantClear.statusCode).toBe(400);

    const rs = await app.inject({ method: 'POST', url: '/api/runsheet', headers: h, payload: { eventId: event.id, at: '2026-12-20T13:00:00Z', title: 'Baraat' } });
    expect(rs.statusCode).toBe(201);
    const orphan = await app.inject({ method: 'POST', url: '/api/runsheet', headers: h, payload: { eventId: 'nope', at: '2026-12-20T13:00:00Z', title: 'X' } });
    expect(orphan.statusCode).toBe(400);

    const rem = await app.inject({ method: 'POST', url: '/api/reminders', headers: h, payload: { text: 'Call', dueAt: '2026-12-20T10:00:00Z', repeat: 'daily' } });
    expect(rem.json()).toMatchObject({ userId: owner.userId, done: false, repeat: 'daily' });

    expect((await app.inject({ method: 'POST', url: '/api/commands', headers: h, payload: {} })).statusCode).toBe(405);
    expect((await app.inject({ method: 'GET', url: '/api/bogus', headers: h })).statusCode).toBe(404);

    const del = await app.inject({ method: 'DELETE', url: `/api/events/${event.id}`, headers: h });
    expect(del.statusCode).toBe(200);
    expect(t.hub.store.list('runsheet')).toHaveLength(0); // cascaded

    const msg = t.hub.store.put('inbox', { channel: 'whatsapp', direction: 'in', from: '+91', body: 'hi', threadKey: '+91' } as never);
    const read = await app.inject({ method: 'PATCH', url: `/api/inbox/${msg.id}`, headers: h, payload: { read: true } });
    expect(read.json().read).toBe(true);

    const snap = await app.inject({ method: 'GET', url: '/api/snapshot', headers: h });
    expect(Object.keys(snap.json()).sort()).toEqual(['approvals', 'commands', 'devices', 'events', 'inbox', 'notices', 'reminders', 'runsheet', 'sessions', 'vendors']);
  });

  it('serves a hint page when the client is not built and JSON 404 for unknown api', async () => {
    t = await makeHub();
    const page = await t.hub.app.inject({ method: 'GET', url: '/events/123', headers: { accept: 'text/html' } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('npm run build');
    const api = await t.hub.app.inject({ method: 'GET', url: '/webhooks/nothing' });
    expect(api.statusCode).toBe(404);
  });
});

describe('static client', () => {
  it('serves client/dist with SPA fallback and long-cache assets', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { createHub } = await import('../src/core/app.ts');
    const { createLogger } = await import('../src/util/log.ts');
    const { fakeIntegrations, fakeOrchestratorFactory, tempDir, testConfig } = await import('./helpers.ts');
    const dir = tempDir();
    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), '<!doctype html><title>Orbit</title>');
    writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    const hub = await createHub({
      config: testConfig(join(dir, 'data')),
      createOrchestrator: fakeOrchestratorFactory(),
      createIntegrations: fakeIntegrations,
      log: createLogger('silent'),
      clientDist: dist,
    });
    try {
      const root = await hub.app.inject({ method: 'GET', url: '/' });
      expect(root.body).toContain('<title>Orbit</title>');
      const deep = await hub.app.inject({ method: 'GET', url: '/approvals/abc' });
      expect(deep.statusCode).toBe(200);
      expect(deep.body).toContain('<title>Orbit</title>');
      expect(deep.headers['cache-control']).toBe('no-cache');
      const asset = await hub.app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
      expect(asset.headers['cache-control']).toContain('immutable');
      expect((await hub.app.inject({ method: 'GET', url: '/assets/missing.js' })).statusCode).toBe(404);
      expect((await hub.app.inject({ method: 'GET', url: '/api/nope/a/b' })).statusCode).toBe(401);
    } finally {
      await hub.stop();
    }
  });
});
