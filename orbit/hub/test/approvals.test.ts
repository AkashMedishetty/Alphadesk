import { afterEach, describe, expect, it } from 'vitest';
import { APPROVAL_TTL_MS, canDecide } from '../src/core/approvals.ts';
import { addUserDevice, bootstrapOwner, makeHub, type TestHub } from './helpers.ts';

let t: TestHub | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

describe('role rules', () => {
  it('owner decides everything, member not agent_session/run_on_device, viewer nothing', () => {
    expect(canDecide('owner', 'agent_session')).toBe(true);
    expect(canDecide('member', 'send_whatsapp')).toBe(true);
    expect(canDecide('member', 'agent_session')).toBe(false);
    expect(canDecide('member', 'run_on_device')).toBe(false);
    expect(canDecide('viewer', 'send_email')).toBe(false);
  });
});

describe('approvals flow', () => {
  it('request creates a pending approval + notice and links it to its command', async () => {
    t = await makeHub();
    const { approvals, store } = t.hub;
    const cmd = store.put('commands', { userId: 'u', text: 'tell the florist' } as never);
    const a = approvals.request({ kind: 'send_whatsapp', title: 'WhatsApp to Rose', summary: 'Hi Rose', payload: { to: '+91', text: 'Hi' }, commandId: cmd.id });
    expect(a).toMatchObject({ state: 'pending', requestedBy: 'agent', kind: 'send_whatsapp' });
    expect(store.get('commands', cmd.id)!.approvalIds).toEqual([a.id]);
    const notice = store.list('notices').at(-1)!;
    expect(notice).toMatchObject({ level: 'warn', href: `/approvals/${a.id}` });
    expect(notice.title).toContain('WhatsApp to Rose');
  });

  it('approve runs the registered executor with the edited text; result is stored', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const calls: Array<{ id: string; edited?: string }> = [];
    t.hub.approvals.registerExecutor('send_whatsapp', async (a, edited) => {
      calls.push({ id: a.id, edited });
      return 'sent wamid.123';
    });
    const a = t.hub.approvals.request({ kind: 'send_whatsapp', title: 'WA', summary: 's', payload: {}, editableText: 'draft' });
    const res = await t.hub.app.inject({
      method: 'POST',
      url: `/api/approvals/${a.id}/decide`,
      headers: owner.headers,
      payload: { decision: 'approve', editedText: 'final text' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ state: 'executed', result: 'sent wamid.123', editableText: 'final text', decidedBy: owner.userId });
    expect(calls).toEqual([{ id: a.id, edited: 'final text' }]);

    const again = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${a.id}/decide`, headers: owner.headers, payload: { decision: 'approve' } });
    expect(again.statusCode).toBe(409);
  });

  it('failing or missing executors mark the approval failed; reject never executes', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    let ran = false;
    t.hub.approvals.registerExecutor('send_email', async () => {
      ran = true;
      throw new Error('SMTP down');
    });
    const a = t.hub.approvals.request({ kind: 'send_email', title: 'Mail', summary: 's', payload: {} });
    const r1 = await t.hub.approvals.decide(a.id, { decision: 'approve', user: { id: owner.userId, role: 'owner' } });
    expect(r1).toMatchObject({ state: 'failed', result: 'SMTP down' });
    expect(t.hub.store.list('notices').some((n) => n.title === 'Failed: Mail')).toBe(true);

    const b = t.hub.approvals.request({ kind: 'create_calendar_event', title: 'Cal', summary: 's', payload: {} });
    const r2 = await t.hub.approvals.decide(b.id, { decision: 'approve', user: { id: owner.userId, role: 'owner' } });
    expect(r2.state).toBe('failed');
    expect(r2.result).toMatch(/No executor/);

    ran = false;
    const c = t.hub.approvals.request({ kind: 'send_email', title: 'Mail 2', summary: 's', payload: {} });
    const r3 = await t.hub.approvals.decide(c.id, { decision: 'reject', user: { id: owner.userId, role: 'owner' } });
    expect(r3.state).toBe('rejected');
    expect(ran).toBe(false);
  });

  it('enforces roles over HTTP', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const member = await addUserDevice(t.hub, owner.headers, 'member');
    const viewer = await addUserDevice(t.hub, owner.headers, 'viewer');
    t.hub.approvals.registerExecutor('send_whatsapp', async () => 'ok');
    const wa = t.hub.approvals.request({ kind: 'send_whatsapp', title: 'WA', summary: 's', payload: {} });
    const sess = t.hub.approvals.request({ kind: 'agent_session', title: 'S', summary: 'goal', payload: { title: 'S', goal: 'goal' } });

    const v = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${wa.id}/decide`, headers: viewer.headers, payload: { decision: 'approve' } });
    expect(v.statusCode).toBe(403);
    const m1 = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${sess.id}/decide`, headers: member.headers, payload: { decision: 'approve' } });
    expect(m1.statusCode).toBe(403);
    expect(t.hub.store.get('approvals', sess.id)!.state).toBe('pending');
    const m2 = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${wa.id}/decide`, headers: member.headers, payload: { decision: 'approve' } });
    expect(m2.json().state).toBe('executed');
    const o = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/${sess.id}/decide`, headers: owner.headers, payload: { decision: 'approve' } });
    expect(o.json().state).toBe('executed');
    expect(typeof o.json().payload.sessionId).toBe('string');
    expect(t.hub.store.get('sessions', o.json().payload.sessionId)).toMatchObject({ title: 'S', state: 'running' });
    const missing = await t.hub.app.inject({ method: 'POST', url: `/api/approvals/nope/decide`, headers: owner.headers, payload: { decision: 'approve' } });
    expect(missing.statusCode).toBe(404);
  });

  it('expires pending approvals after 7 days via the scheduler', async () => {
    let now = new Date('2026-12-01T00:00:00Z');
    t = await makeHub({ now: () => now });
    const a = t.hub.approvals.request({ kind: 'send_email', title: 'old', summary: 's', payload: {} });
    now = new Date(now.getTime() + APPROVAL_TTL_MS - 1000);
    expect(t.hub.scheduler.tick().expired).toBe(0);
    now = new Date(now.getTime() + 2000);
    expect(t.hub.scheduler.tick().expired).toBe(1);
    expect(t.hub.store.get('approvals', a.id)!.state).toBe('expired');
  });
});

describe('sessions + device actions create approvals', () => {
  it('POST /api/sessions: approval by default, immediate session for owner autoApprove', async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const member = await addUserDevice(t.hub, owner.headers, 'member');
    const pending = await t.hub.app.inject({ method: 'POST', url: '/api/sessions', headers: owner.headers, payload: { title: 'Seating', goal: 'Plan seating' } });
    expect(pending.statusCode).toBe(202);
    expect(pending.json()).toMatchObject({ kind: 'agent_session', state: 'pending', payload: { title: 'Seating', goal: 'Plan seating' } });

    const before = t.hub.store.list('notices').length;
    const auto = await t.hub.app.inject({ method: 'POST', url: '/api/sessions', headers: owner.headers, payload: { title: 'Sim', goal: 'Simulate', autoApprove: true } });
    expect(auto.statusCode).toBe(201);
    expect(auto.json()).toMatchObject({ title: 'Sim', goal: 'Simulate', state: 'running' });
    expect(t.hub.store.list('notices').length).toBe(before); // no "approval needed" noise

    // members cannot self-approve sessions; they get a pending approval instead
    const m = await t.hub.app.inject({ method: 'POST', url: '/api/sessions', headers: member.headers, payload: { title: 'X', goal: 'Y', autoApprove: true } });
    expect(m.statusCode).toBe(202);
    expect(m.json().state).toBe('pending');

    const sid = auto.json().id;
    expect((await t.hub.app.inject({ method: 'POST', url: `/api/sessions/${sid}/message`, headers: owner.headers, payload: { text: 'go' } })).json()).toEqual({ ok: true });
    expect(t.orch.sent).toEqual([{ sessionId: sid, text: 'go' }]);
    const stop = await t.hub.app.inject({ method: 'POST', url: `/api/sessions/${sid}/stop`, headers: owner.headers });
    expect(stop.json().state).toBe('stopped');

    t.hub.bus.sessionLog({ sessionId: sid, kind: 'text', text: 'hello' });
    const log = await t.hub.app.inject({ method: 'GET', url: `/api/sessions/${sid}/log`, headers: owner.headers });
    expect(log.json()).toMatchObject([{ sessionId: sid, kind: 'text', text: 'hello' }]);
  });

  it("device 'run' becomes a run_on_device approval; other actions need an online helper", async () => {
    t = await makeHub();
    const owner = await bootstrapOwner(t.hub);
    const helper = await addUserDevice(t.hub, owner.headers, 'member', 'helper');
    const run = await t.hub.app.inject({
      method: 'POST',
      url: `/api/devices/${helper.deviceId}/action`,
      headers: owner.headers,
      payload: { action: 'run', args: { command: 'npm test' } },
    });
    expect(run.statusCode).toBe(202);
    expect(run.json()).toMatchObject({ kind: 'run_on_device', state: 'pending', summary: '$ npm test', payload: { deviceId: helper.deviceId } });

    const offline = await t.hub.app.inject({ method: 'POST', url: `/api/devices/${helper.deviceId}/action`, headers: owner.headers, payload: { action: 'notify', args: { title: 'x' } } });
    expect(offline.statusCode).toBe(409);
    const bad = await t.hub.app.inject({ method: 'POST', url: `/api/devices/${helper.deviceId}/action`, headers: owner.headers, payload: { action: 'format_disk' } });
    expect(bad.statusCode).toBe(400);
  });
});
