import { afterEach, describe, expect, it } from 'vitest';
import type { Notice, ServerMsg } from '../../shared/protocol.ts';
import { PAIRING_FAILS_GLOBAL, PAIRING_FAILS_PER_IP, PAIRING_MAX_ACTIVE, hashToken } from '../src/core/auth.ts';
import { SECRET, addUserDevice, bootstrapOwner, makeHub, type TestHub } from './helpers.ts';

let t: TestHub | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('bootstrap', () => {
  it('requires the setup secret, works once, and stores only token hashes', async () => {
    t = await makeHub();
    const { app } = t.hub;
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.json()).toMatchObject({ ok: true, mockAI: true, setup: false });

    const base = { ownerName: 'Akash', deviceName: 'Tab', kind: 'tablet', platform: 'android' };
    const bad = await app.inject({ method: 'POST', url: '/api/bootstrap', payload: { ...base, setupSecret: 'nope' } });
    expect(bad.statusCode).toBe(403);
    const invalid = await app.inject({ method: 'POST', url: '/api/bootstrap', payload: { ...base, kind: 'toaster', setupSecret: SECRET } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toMatch(/kind/);

    const ok = await app.inject({ method: 'POST', url: '/api/bootstrap', payload: { ...base, setupSecret: SECRET } });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.user).toMatchObject({ name: 'Akash', role: 'owner' });
    expect(body.device).toMatchObject({ name: 'Tab', kind: 'tablet', userId: body.user.id });

    const rows = t.hub.db.prepare('SELECT token_hash FROM device_tokens').all() as Array<{ token_hash: string }>;
    expect(rows).toEqual([{ token_hash: hashToken(body.deviceToken) }]);

    const again = await app.inject({ method: 'POST', url: '/api/bootstrap', payload: { ...base, setupSecret: SECRET } });
    expect(again.statusCode).toBe(409);

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `Bearer ${body.deviceToken}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.id).toBe(body.user.id);
  });

  it('rejects /api routes without a valid bearer token', async () => {
    t = await makeHub();
    await bootstrapOwner(t.hub);
    for (const url of ['/api/me', '/api/snapshot', '/api/events', '/api/push/vapid']) {
      const res = await t.hub.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
    const res = await t.hub.app.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer forged' } });
    expect(res.statusCode).toBe(401);
  });

  it('adopts demo data created before the first owner', async () => {
    t = await makeHub({ demo: true });
    const owner = await bootstrapOwner(t.hub);
    const reminders = t.hub.store.list('reminders');
    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders.every((r) => r.userId === owner.userId)).toBe(true);
    expect(t.hub.store.list('devices').every((d) => d.userId === owner.userId)).toBe(true);
  });
});

describe('pairing', () => {
  it('shows the code only on owner devices (targeted, not stored) and never returns it to the requester', async () => {
    t = await makeHub();
    const { app } = t.hub;
    const early = await app.inject({ method: 'POST', url: '/api/pair/start', payload: { name: 'Mac', kind: 'helper', platform: 'macos' } });
    expect(early.statusCode).toBe(409);

    const owner = await bootstrapOwner(t.hub);
    const viewer = await addUserDevice(t.hub, owner.headers, 'viewer');
    const delivered: Array<{ deviceId: string; msg: ServerMsg }> = [];
    t.hub.notify.deliver = (deviceId, msg) => delivered.push({ deviceId, msg });
    const start = await app.inject({ method: 'POST', url: '/api/pair/start', payload: { name: 'Mac', kind: 'helper', platform: 'macos' } });
    expect(start.statusCode).toBe(200);
    const { pairingId, ...rest } = start.json();
    expect(pairingId).toBeTruthy();
    expect(rest).not.toHaveProperty('code');

    // not in the shared notices collection (which viewers can read) …
    expect(t.hub.store.list('notices').some((n) => n.title.startsWith('Pairing code'))).toBe(false);
    const viewerNotices = await app.inject({ method: 'GET', url: '/api/notices', headers: viewer.headers });
    expect(viewerNotices.body).not.toContain('Pairing code');
    // … only delivered to owner devices
    expect(delivered.map((d) => d.deviceId)).toEqual([owner.deviceId]);
    const msg = delivered[0].msg as Extract<ServerMsg, { t: 'upsert' }>;
    const notice = msg.item as Notice;
    expect(msg.c).toBe('notices');
    expect(notice.level).toBe('urgent');
    const code = notice.title.replace(/\D/g, '');
    expect(code).toHaveLength(6);

    const wrong = await app.inject({ method: 'POST', url: '/api/pair/complete', payload: { pairingId, code: code === '000000' ? '111111' : '000000' } });
    expect(wrong.statusCode).toBe(403);

    const ok = await app.inject({ method: 'POST', url: '/api/pair/complete', payload: { pairingId, code: `${code.slice(0, 3)} ${code.slice(3)}` } });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.device).toMatchObject({ name: 'Mac', kind: 'helper', platform: 'macos', userId: owner.userId });

    const reuse = await app.inject({ method: 'POST', url: '/api/pair/complete', payload: { pairingId, code } });
    expect(reuse.statusCode).toBe(404);

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `Bearer ${body.deviceToken}` } });
    expect(me.json().device.id).toBe(body.device.id);
  });

  it('locks a pairing after too many wrong codes and limits pending pairings', async () => {
    t = await makeHub();
    await bootstrapOwner(t.hub);
    const { pairingId, code } = t.hub.auth.startPairing({ name: 'x', kind: 'phone', platform: 'ios' });
    const wrong = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 4; i++) expect(() => t!.hub.auth.completePairing({ pairingId, code: wrong })).toThrow(/Wrong code/);
    expect(() => t!.hub.auth.completePairing({ pairingId, code: wrong })).toThrow(/Too many/);
    expect(() => t!.hub.auth.completePairing({ pairingId, code })).toThrow(/expired or not found/);

    for (let i = 0; i < PAIRING_MAX_ACTIVE; i++) t.hub.auth.startPairing({ name: `d${i}`, kind: 'phone', platform: 'ios' }, '10.0.0.9');
    expect(() => t!.hub.auth.startPairing({ name: 'dx', kind: 'phone', platform: 'ios' }, '10.0.0.9')).toThrow(/Too many pending/);
    // the cap is per client: one client holding pairings does not lock everyone else out
    expect(() => t!.hub.auth.startPairing({ name: 'other', kind: 'phone', platform: 'ios' }, '10.0.0.10')).not.toThrow();
  });

  it('rate-limits wrong codes per client and globally (no brute force by restarting pairings)', async () => {
    t = await makeHub();
    await bootstrapOwner(t.hub);
    const a = t.hub.auth;
    let fails = 0;
    // one attacker IP: restart pairings and keep guessing until the per-IP budget is spent
    while (fails < PAIRING_FAILS_PER_IP) {
      const { pairingId, code } = a.startPairing({ name: 'x', kind: 'phone', platform: 'ios' }, '10.1.1.1');
      for (let i = 0; i < 4 && fails < PAIRING_FAILS_PER_IP; i++, fails++) {
        expect(() => a.completePairing({ pairingId, code: code === '000000' ? '111111' : '000000' }, '10.1.1.1')).toThrow(/Wrong code|Too many/);
      }
    }
    const next = a.startPairing({ name: 'y', kind: 'phone', platform: 'ios' }, '10.1.1.2');
    expect(() => a.completePairing({ pairingId: next.pairingId, code: next.code }, '10.1.1.1')).toThrow(/Too many wrong codes; try again later/);
    // another client still pairs
    expect(a.completePairing({ pairingId: next.pairingId, code: next.code }, '10.1.1.2').device.name).toBe('y');

    // global budget: spread over many IPs, wrong guesses stop at PAIRING_FAILS_GLOBAL per hour
    let blocked = false;
    for (let i = 0; i < PAIRING_FAILS_GLOBAL + 10 && !blocked; i++) {
      try {
        a.completePairing({ pairingId: 'nope', code: '000000' }, `10.2.${i >> 8}.${i & 255}`);
      } catch (e) {
        if (/try again later/.test((e as Error).message)) blocked = true;
      }
    }
    expect(blocked).toBe(true);
  });

  it('rate-limits wrong setup secrets on bootstrap', async () => {
    t = await makeHub();
    const body = { ownerName: 'A', deviceName: 'T', kind: 'tablet', platform: 'android', setupSecret: 'guess' };
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await t.hub.app.inject({ method: 'POST', url: '/api/bootstrap', payload: body })).statusCode;
    expect(last).toBe(429);
  });

  it('expires pairings after 10 minutes', async () => {
    let now = new Date('2026-12-16T10:00:00Z');
    t = await makeHub({ now: () => now });
    await bootstrapOwner(t.hub);
    const { pairingId, code } = t.hub.auth.startPairing({ name: 'x', kind: 'phone', platform: 'ios' });
    now = new Date(now.getTime() + 11 * 60_000);
    expect(() => t!.hub.auth.completePairing({ pairingId, code })).toThrow(/expired/);
  });
});

describe('roles', () => {
  it('viewers are read-only; owners manage users and devices', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const viewer = await addUserDevice(t.hub, owner.headers, 'viewer');
    const member = await addUserDevice(t.hub, owner.headers, 'member');
    const { app } = t.hub;

    expect((await app.inject({ method: 'GET', url: '/api/events', headers: viewer.headers })).statusCode).toBe(200);
    const write = await app.inject({ method: 'POST', url: '/api/reminders', headers: viewer.headers, payload: { text: 'x', dueAt: new Date().toISOString() } });
    expect(write.statusCode).toBe(403);
    const cmd = await app.inject({ method: 'POST', url: '/api/command', headers: viewer.headers, payload: { text: 'hi' } });
    expect(cmd.statusCode).toBe(403);

    const mkUser = await app.inject({ method: 'POST', url: '/api/users', headers: member.headers, payload: { name: 'z', role: 'owner' } });
    expect(mkUser.statusCode).toBe(403);
    const memberWrite = await app.inject({ method: 'POST', url: '/api/reminders', headers: member.headers, payload: { text: 'x', dueAt: new Date().toISOString() } });
    expect(memberWrite.statusCode).toBe(201);

    const users = (await app.inject({ method: 'GET', url: '/api/users', headers: owner.headers })).json();
    expect(users.map((u: { role: string }) => u.role).sort()).toEqual(['member', 'owner', 'viewer']);

    const demoteLast = await app.inject({ method: 'PATCH', url: `/api/users/${owner.userId}`, headers: owner.headers, payload: { role: 'member' } });
    expect(demoteLast.statusCode).toBe(409);

    const revoke = await app.inject({ method: 'DELETE', url: `/api/devices/${viewer.deviceId}`, headers: owner.headers });
    expect(revoke.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: viewer.headers })).statusCode).toBe(401);
  });
});
