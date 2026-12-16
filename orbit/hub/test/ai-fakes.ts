/**
 * In-memory fakes of HubContext for the AI module's tests. Independent of hub core internals.
 */
import type {
  Approval,
  ApprovalKind,
  CollectionName,
  Collections,
  Command,
  HelperAction,
  ID,
  Notice,
  SessionLogLine,
} from '../../shared/protocol.ts';
import type { ApprovalExecutor, Config, HubContext, IntegrationRegistry } from '../src/context.ts';

let seq = 0;
const nextId = (): ID => `T${String(++seq).padStart(6, '0')}`;

export interface FakeCtx extends HubContext {
  clock: { now: Date };
  deltas: Array<{ commandId: ID; text: string }>;
  sessionLines: SessionLogLine[];
  notices: Notice[];
  helperCalls: Array<{ deviceId: ID; action: HelperAction; args: Record<string, unknown> }>;
  helperImpl: (deviceId: ID, action: HelperAction, args: Record<string, unknown>) => Promise<unknown>;
  online: ID[];
  executors: Map<ApprovalKind, ApprovalExecutor>;
  logs: Array<{ level: string; msg: string }>;
  /** Mimics core's decide(): approve → run executor → executed/failed. */
  decide(approvalId: ID, decision: 'approve' | 'reject', editedText?: string): Promise<Approval>;
  newCommand(text: string, userId?: ID): Command;
}

export function createFakeCtx(opts: { config?: Partial<Config>; now?: Date; integrations?: IntegrationRegistry } = {}): FakeCtx {
  const data = new Map<CollectionName, Map<ID, Record<string, unknown>>>();
  const kv = new Map<string, unknown>();
  const coll = (c: CollectionName) => {
    let m = data.get(c);
    if (!m) data.set(c, (m = new Map()));
    return m;
  };
  const clock = { now: opts.now ?? new Date('2026-12-16T06:30:00Z') };
  const clone = <T>(x: T): T => structuredClone(x);

  const store: HubContext['store'] = {
    list(c, filter) {
      const items = [...coll(c).values()].map(clone) as unknown as Collections[typeof c][];
      if (!filter) return items;
      return items.filter((it) =>
        Object.entries(filter).every(([k, v]) => (it as unknown as Record<string, unknown>)[k] === v),
      );
    },
    get(c, id) {
      const v = coll(c).get(id);
      return v ? (clone(v) as unknown as Collections[typeof c]) : undefined;
    },
    put(c, item) {
      const id = (item as { id?: ID }).id ?? nextId();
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
      set: <T>(k: string, v: T) => void kv.set(k, v),
    },
  };

  const deltas: FakeCtx['deltas'] = [];
  const sessionLines: SessionLogLine[] = [];
  const bus: HubContext['bus'] = {
    commandDelta(commandId, text) {
      deltas.push({ commandId, text });
      const c = store.get('commands', commandId);
      if (c) store.patch('commands', commandId, { answer: c.answer + text });
    },
    commandStep(commandId, step) {
      const c = store.get('commands', commandId);
      if (c) store.patch('commands', commandId, { steps: [...c.steps, { ...step, at: clock.now.toISOString() }] });
    },
    setCommandState(commandId, state, patch = {}) {
      const c = store.get('commands', commandId);
      if (!c) return;
      const fin = state === 'done' || state === 'error' ? { finishedAt: clock.now.toISOString() } : {};
      store.patch('commands', commandId, { ...patch, ...fin, state });
    },
    sessionLog(input) {
      const line: SessionLogLine = { ...input, at: input.at ?? clock.now.toISOString() };
      sessionLines.push(line);
      const s = store.get('sessions', line.sessionId);
      if (s && line.text.trim()) store.patch('sessions', s.id, { recent: [...s.recent, line.text].slice(-6) });
    },
  };

  const notices: Notice[] = [];
  const executors = new Map<ApprovalKind, ApprovalExecutor>();
  const approvals: HubContext['approvals'] = {
    request(input) {
      const a = store.put('approvals', {
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        payload: input.payload,
        editableText: input.editableText,
        state: 'pending',
        requestedBy: input.requestedBy ?? 'agent',
        commandId: input.commandId,
        eventId: input.eventId,
        createdAt: clock.now.toISOString(),
      });
      if (input.commandId) {
        const c = store.get('commands', input.commandId);
        if (c) store.patch('commands', c.id, { approvalIds: [...c.approvalIds, a.id] });
      }
      return a;
    },
    registerExecutor(kind, exec) {
      executors.set(kind, exec);
    },
  };

  const helperCalls: FakeCtx['helperCalls'] = [];
  const logs: FakeCtx['logs'] = [];
  const ctx: FakeCtx = {
    config: {
      port: 0,
      dataDir: '/tmp/none',
      publicUrl: 'http://localhost',
      timezone: 'Asia/Kolkata',
      model: 'claude-opus-5-5',
      setupSecret: 'x',
      ...opts.config,
    },
    store,
    bus,
    approvals,
    notify: {
      notice(n) {
        const full: Notice = { ...n, id: nextId(), createdAt: clock.now.toISOString(), read: false };
        notices.push(full);
        return full;
      },
    },
    helpers: {
      request: (deviceId, action, args) => {
        helperCalls.push({ deviceId, action, args });
        return ctx.helperImpl(deviceId, action, args);
      },
      onlineHelpers: () => ctx.online,
    },
    log: {
      info: (msg) => void logs.push({ level: 'info', msg }),
      warn: (msg) => void logs.push({ level: 'warn', msg }),
      error: (msg) => void logs.push({ level: 'error', msg }),
    },
    now: () => new Date(clock.now.getTime()),
    integrations: opts.integrations ?? {},
    clock,
    deltas,
    sessionLines,
    notices,
    helperCalls,
    helperImpl: async () => ({ ok: true }),
    online: [],
    executors,
    logs,
    async decide(approvalId, decision, editedText) {
      const a = store.get('approvals', approvalId);
      if (!a) throw new Error('no approval');
      if (a.state !== 'pending') throw new Error(`already ${a.state}`);
      if (decision === 'reject') return store.patch('approvals', approvalId, { state: 'rejected' })!;
      const approved = store.patch('approvals', approvalId, {
        state: 'approved',
        ...(editedText !== undefined ? { editableText: editedText } : {}),
      })!;
      const exec = executors.get(a.kind);
      if (!exec) return store.patch('approvals', approvalId, { state: 'failed', result: 'no executor' })!;
      try {
        const result = await exec(approved, editedText);
        return store.patch('approvals', approvalId, { state: 'executed', result })!;
      } catch (err) {
        return store.patch('approvals', approvalId, { state: 'failed', result: (err as Error).message })!;
      }
    },
    newCommand(text, userId = 'U1') {
      return store.put('commands', {
        userId,
        text,
        state: 'queued',
        steps: [],
        answer: '',
        approvalIds: [],
        createdAt: clock.now.toISOString(),
      });
    },
  };
  return ctx;
}

/** Small realistic dataset (mirrors the demo seed). Times relative to the fake clock. */
export function seed(ctx: FakeCtx) {
  const now = ctx.clock.now.getTime();
  const at = (min: number) => new Date(now + min * 60_000).toISOString();
  const iso = ctx.clock.now.toISOString();
  const v = (x: Omit<Collections['vendors'], 'id' | 'updatedAt'>) => ctx.store.put('vendors', { ...x, updatedAt: iso });
  const florist = v({ name: 'Rose & Petal Florists', category: 'florist', phone: '+919820011122', email: 'orders@roseandpetal.example' });
  const caterer = v({ name: 'Spice Route Caterers', category: 'caterer', phone: '+919820033344', email: 'events@spiceroute.example' });
  const dj = v({ name: 'DJ Kabir', category: 'dj', phone: '+919833012345' });
  const sound = v({ name: 'BassLine Sound & Light', category: 'sound', phone: '+919820055566' });
  const e = (x: Omit<Collections['events'], 'id' | 'updatedAt'>) => ctx.store.put('events', { ...x, updatedAt: iso });
  const sangeet = e({
    title: 'Mehta–Kapoor Wedding · Sangeet',
    client: 'Mehta & Kapoor families',
    venue: 'The Oberoi Udaivilas, Udaipur — Lakeside lawn',
    startsAt: at(-180),
    endsAt: at(300),
    status: 'live',
    vendorIds: [caterer.id, sound.id, dj.id],
    issues: ['DJ console arriving late — backup on standby'],
  });
  const offsite = e({
    title: 'Zentrix Leadership Offsite',
    client: 'Zentrix Technologies',
    venue: 'Fairmont Jaipur',
    startsAt: at(6 * 24 * 60),
    status: 'planning',
    vendorIds: [sound.id],
    issues: ['Rooming list not received', 'AV quote awaiting approval'],
  });
  const djSet = ctx.store.put('runsheet', { eventId: sangeet.id, at: at(8), title: 'DJ set + open dance floor', owner: 'DJ Kabir', vendorId: dj.id, done: false });
  ctx.store.put('runsheet', { eventId: sangeet.id, at: at(60), title: 'Dinner service opens', owner: 'Spice Route Caterers', vendorId: caterer.id, done: false });
  return { florist, caterer, dj, sound, sangeet, offsite, djSet };
}

export async function waitFor(pred: () => boolean, timeoutMs = 3000, stepMs = 5): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

export function commandOf(ctx: FakeCtx, id: ID): Command {
  return ctx.store.get('commands', id)!;
}

export const isTerminal = (c: Command) => ['done', 'error', 'waiting_approval'].includes(c.state);
