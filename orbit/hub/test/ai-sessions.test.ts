import { afterEach, describe, expect, it } from 'vitest';
import { createOrchestratorWith } from '../src/ai/index.ts';
import type { ManagedApi, ManagedEvent, ManagedEventParams } from '../src/ai/llm.ts';
import { heuristicTriage } from '../src/ai/triage.ts';
import { createFakeCtx, seed, waitFor } from './ai-fakes.ts';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
});

/** A controllable async stream of events. */
class Channel implements AsyncIterable<ManagedEvent> {
  private queue: ManagedEvent[] = [];
  private waiting: Array<(r: IteratorResult<ManagedEvent>) => void> = [];
  private failWith?: Error;
  private ended = false;
  private rejecters: Array<(e: Error) => void> = [];
  push(...evs: Array<Record<string, unknown>>): void {
    for (const ev of evs) {
      const w = this.waiting.shift();
      this.rejecters.shift();
      if (w) w({ value: ev as unknown as ManagedEvent, done: false });
      else this.queue.push(ev as unknown as ManagedEvent);
    }
  }
  fail(err: Error): void {
    this.failWith = err;
    const r = this.rejecters.shift();
    this.waiting.shift();
    r?.(err);
  }
  end(): void {
    this.ended = true;
    this.waiting.shift()?.({ value: undefined, done: true });
  }
  [Symbol.asyncIterator](): AsyncIterator<ManagedEvent> {
    return {
      next: () => {
        if (this.queue.length) return Promise.resolve({ value: this.queue.shift()!, done: false });
        if (this.failWith) return Promise.reject(this.failWith);
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve, reject) => {
          this.waiting.push(resolve);
          this.rejecters.push(reject);
        });
      },
      return: async () => ({ value: undefined, done: true }),
    };
  }
}

class FakeManaged implements ManagedApi {
  ops: string[] = [];
  created: Array<{ agentId: string; environmentId: string; title: string }> = [];
  sent: ManagedEventParams[] = [];
  streams: Channel[] = [];
  historyEvents: Array<Record<string, unknown>> = [];
  async createSession(input: { agentId: string; environmentId: string; title: string }) {
    this.created.push(input);
    return { id: 'sesn_01' };
  }
  async openStream() {
    this.ops.push('open');
    const c = new Channel();
    this.streams.push(c);
    return c;
  }
  async *history() {
    this.ops.push('history');
    for (const e of this.historyEvents) yield e as unknown as ManagedEvent;
  }
  async send(_sid: string, events: ManagedEventParams[]) {
    this.ops.push(`send:${events.map((e) => e.type).join(',')}`);
    this.sent.push(...events);
  }
}

function managedSetup() {
  const ctx = createFakeCtx({ config: { anthropicApiKey: 'sk-test', managedAgentId: 'agent_01', managedEnvironmentId: 'env_01' } });
  const managed = new FakeManaged();
  const orch = createOrchestratorWith(ctx, {
    managed,
    llm: { stream: () => { throw new Error('unused'); }, create: async () => { throw new Error('unused'); } },
  });
  disposers.push(() => orch.dispose());
  return { ctx, managed, orch };
}

const ev = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, processed_at: '2026-12-16T06:30:00Z', ...extra });

describe('Managed Agents sessions', () => {
  it('creates a session, opens the stream before sending the goal, and mirrors events', async () => {
    const { ctx, managed, orch } = managedSetup();
    const id = await orch.sessions.start({ title: 'Arrival sim', goal: 'Simulate guest arrival' });
    expect(managed.created).toEqual([{ agentId: 'agent_01', environmentId: 'env_01', title: 'Arrival sim' }]);
    expect(managed.ops.slice(0, 2)).toEqual(['open', 'send:user.message']);
    expect(managed.sent[0]).toEqual({ type: 'user.message', content: [{ type: 'text', text: 'Simulate guest arrival' }] });
    const s0 = ctx.store.get('sessions', id)!;
    expect(s0).toMatchObject({ externalId: 'sesn_01', source: 'orbit' });
    expect(s0.url).toContain('sesn_01');

    const stream = managed.streams[0];
    stream.push(
      ev('e1', 'session.status_running'),
      ev('e2', 'agent.message', { content: [{ type: 'text', text: 'Planning the simulation\nStep two' }] }),
      ev('e3', 'agent.tool_use', { name: 'bash', input: { command: 'python sim.py' }, evaluated_permission: 'allow' }),
      ev('e4', 'agent.tool_result', { tool_use_id: 'e3', content: [{ type: 'text', text: '3 scenarios passed' }] }),
      ev('e5', 'agent.tool_use', { name: 'bash', input: { command: 'curl evil' }, evaluated_permission: 'ask' }),
      ev('e6', 'session.usage', { usage: { list_cost: { amount: '137', currency: 'USD' } } }),
    );
    await waitFor(() => ctx.store.get('sessions', id)!.costUsd === 1.37);
    expect(ctx.store.get('sessions', id)!.state).toBe('running');
    const texts = ctx.sessionLines.map((l) => `${l.kind}:${l.text}`);
    expect(texts).toContain('text:Planning the simulation');
    expect(texts).toContain('text:Step two');
    expect(texts).toContain('tool:bash python sim.py');
    expect(texts).toContain('tool_result:3 scenarios passed');
    await waitFor(() => managed.sent.some((e) => e.type === 'user.tool_confirmation'));
    expect(managed.sent.find((e) => e.type === 'user.tool_confirmation')).toMatchObject({ tool_use_id: 'e5', result: 'deny' });

    stream.push(ev('e7', 'session.status_idle', { stop_reason: { type: 'end_turn' }, stop_details: null }));
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'idle');
  });

  it('reconnects losslessly: reopens, replays history, dedupes by event id', async () => {
    const { ctx, managed, orch } = managedSetup();
    disposers.push(() => undefined);
    const id = await orch.sessions.start({ title: 't', goal: 'g' });
    managed.streams[0].push(ev('a1', 'session.status_running'), ev('a2', 'agent.message', { content: [{ type: 'text', text: 'first line' }] }));
    await waitFor(() => ctx.sessionLines.some((l) => l.text === 'first line'));
    managed.historyEvents = [
      ev('a1', 'session.status_running'),
      ev('a2', 'agent.message', { content: [{ type: 'text', text: 'first line' }] }),
      ev('a3', 'agent.message', { content: [{ type: 'text', text: 'missed while disconnected' }] }),
    ];
    managed.streams[0].fail(new Error('socket hang up'));
    await waitFor(() => managed.streams.length === 2, 5000);
    await waitFor(() => ctx.sessionLines.some((l) => l.text === 'missed while disconnected'));
    managed.streams[1].push(ev('a3', 'agent.message', { content: [{ type: 'text', text: 'missed while disconnected' }] }), ev('a4', 'session.status_terminated'));
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'done');
    expect(ctx.sessionLines.filter((l) => l.text === 'first line')).toHaveLength(1);
    expect(ctx.sessionLines.filter((l) => l.text === 'missed while disconnected')).toHaveLength(1);
    expect(managed.ops).toContain('history');
  });

  it('send() after idle re-opens the stream first; stop() interrupts and stays stopped', async () => {
    const { ctx, managed, orch } = managedSetup();
    const id = await orch.sessions.start({ title: 't', goal: 'g' });
    managed.streams[0].push(ev('b1', 'session.status_idle', { stop_reason: { type: 'end_turn' }, stop_details: null }));
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'idle');
    await new Promise((r) => setTimeout(r, 5));
    managed.ops = [];
    await orch.sessions.send(id, 'Also test rain');
    expect(managed.ops).toEqual(['open', 'send:user.message']);
    expect(ctx.sessionLines.some((l) => l.kind === 'user' && l.text === 'Also test rain')).toBe(true);
    await orch.sessions.stop(id);
    expect(managed.sent.at(-1)).toEqual({ type: 'user.interrupt' });
    expect(ctx.store.get('sessions', id)!.state).toBe('stopped');
    managed.streams[1].push(ev('b2', 'session.status_idle', { stop_reason: { type: 'end_turn' }, stop_details: null }));
    await new Promise((r) => setTimeout(r, 10));
    expect(ctx.store.get('sessions', id)!.state).toBe('stopped');
  });

  it('marks the session errored when creation fails', async () => {
    const { ctx, managed, orch } = managedSetup();
    managed.createSession = async () => {
      throw new Error('403 not allowed');
    };
    await expect(orch.sessions.start({ title: 't', goal: 'g' })).rejects.toThrow('403');
    expect(ctx.store.list('sessions')[0].state).toBe('error');
  });
});

describe('mock sessions', () => {
  it('emits plausible progress and finishes', async () => {
    const ctx = createFakeCtx();
    const orch = createOrchestratorWith(ctx, { sessionTickMs: 2 });
    disposers.push(() => orch.dispose());
    const id = await orch.sessions.start({ title: 'Sim', goal: 'Run a simulation of guest arrival for the sangeet' });
    expect(ctx.store.get('sessions', id)!.state).toBe('starting');
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'done');
    const lines = ctx.sessionLines.filter((l) => l.sessionId === id).map((l) => l.text);
    expect(lines).toContain('Planning…');
    expect(lines.some((l) => l.startsWith('Writing simulation for guest arrival'))).toBe(true);
    expect(lines).toContain('Running 3 scenarios…');
    expect(lines.at(-1)).toMatch(/^Done:/);
    expect(ctx.store.get('sessions', id)!.recent.length).toBeGreaterThan(0);
  });

  it('stop() halts progress', async () => {
    const ctx = createFakeCtx();
    const orch = createOrchestratorWith(ctx, { sessionTickMs: 20 });
    disposers.push(() => orch.dispose());
    const id = await orch.sessions.start({ title: 'Build', goal: 'build a seating chart tool' });
    await orch.sessions.stop(id);
    const n = ctx.sessionLines.length;
    await new Promise((r) => setTimeout(r, 60));
    expect(ctx.sessionLines.length).toBe(n);
    expect(ctx.store.get('sessions', id)!.state).toBe('stopped');
  });

  it('send() replies and completes', async () => {
    const ctx = createFakeCtx();
    const orch = createOrchestratorWith(ctx, { sessionTickMs: 2 });
    disposers.push(() => orch.dispose());
    const id = await orch.sessions.start({ title: 'Sim', goal: 'simulate' });
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'done');
    await orch.sessions.send(id, 'add a rain scenario');
    expect(ctx.store.get('sessions', id)!.state).toBe('running');
    await waitFor(() => ctx.store.get('sessions', id)!.state === 'done');
    expect(ctx.sessionLines.some((l) => l.text.startsWith('Got it — adjusting: add a rain scenario'))).toBe(true);
  });
});

describe('mock triage', () => {
  it('labels with heuristics and drafts replies as approvals', async () => {
    const ctx = createFakeCtx();
    const data = seed(ctx);
    const orch = createOrchestratorWith(ctx, {});
    disposers.push(() => orch.dispose());
    const put = (body: string, from = data.dj.phone!, channel: 'whatsapp' | 'email' = 'whatsapp', subject?: string) =>
      ctx.store.put('inbox', { channel, direction: 'in', from, subject, body, threadKey: from, read: false, receivedAt: ctx.clock.now.toISOString() });

    const urgent = put('Stuck in traffic, running late by 30 min');
    await orch.triage(urgent.id);
    const u = ctx.store.get('inbox', urgent.id)!;
    expect(u.triage).toBe('urgent');
    const a = ctx.store.get('approvals', u.draftApprovalId!)!;
    expect(a).toMatchObject({ kind: 'send_whatsapp', state: 'pending' });
    expect(a.editableText).toContain('DJ Kabir');

    // Re-triage does not create a second draft while one is pending.
    await orch.triage(urgent.id);
    expect(ctx.store.list('approvals')).toHaveLength(1);

    const q = put('Can you confirm the tasting time?', 'Priya <priya@client.example>', 'email', 'Tasting');
    await orch.triage(q.id);
    const qm = ctx.store.get('inbox', q.id)!;
    expect(qm.triage).toBe('needs-reply');
    const qa = ctx.store.get('approvals', qm.draftApprovalId!)!;
    expect(qa.kind).toBe('send_email');
    expect(qa.payload).toMatchObject({ to: 'priya@client.example', subject: 'Re: Tasting' });

    const fyi = put('Thanks, all good!');
    await orch.triage(fyi.id);
    expect(ctx.store.get('inbox', fyi.id)).toMatchObject({ triage: 'fyi' });
    expect(ctx.store.get('inbox', fyi.id)!.draftApprovalId).toBeUndefined();
  });

  it('heuristics classify common messages', () => {
    const ctx = createFakeCtx();
    const m = (body: string) => ({ id: 'x', channel: 'whatsapp' as const, direction: 'in' as const, from: '+91900', body, threadKey: 'k', read: false, receivedAt: '' });
    expect(heuristicTriage(ctx, m('Power cut at the venue!!')).label).toBe('urgent');
    expect(heuristicTriage(ctx, m('Please share the final headcount')).label).toBe('needs-reply');
    expect(heuristicTriage(ctx, m('Photos uploaded to the drive, enjoy')).label).toBe('fyi');
  });
});
