/**
 * Long-running agent sessions.
 * - Managed Agents (beta) when an API key + ORBIT_MANAGED_AGENT_ID + ORBIT_MANAGED_ENV_ID exist:
 *   create a session for the pre-created agent, stream-first then send the goal, mirror events
 *   into ctx.bus.sessionLog / the AgentSession row, reconnect losslessly (history + dedupe).
 * - Otherwise a mock session that emits plausible progress over ~20 s and finishes.
 */
import type { AgentSession, ID, SessionLogLine, SessionState } from '../../../shared/protocol.ts';
import type { HubContext } from '../context.ts';
import type { ManagedApi, ManagedEvent } from './llm.ts';
import { errorMessage, sleep, truncate } from './util.ts';

/** Managed (paid) sessions in these states are not resumed by a message. */
const ENDED_STATES: AgentSession['state'][] = ['stopped', 'error', 'done'];

export interface SessionManagerOptions {
  managed?: ManagedApi;
  agentId?: string;
  environmentId?: string;
  /** Mock progress interval (default 2000 ms → ~20 s per session). */
  tickMs?: number;
  /** Reconnect attempts before a managed session is marked as errored. */
  maxReconnects?: number;
  reconnectBaseMs?: number;
}

interface ManagedRun {
  orbitId: ID;
  externalId: string;
  abort: AbortController;
  consuming: boolean;
  seen: Set<string>;
  stopped: boolean;
  /** Last status seen was terminal for this turn (idle non-requires_action, or terminated). */
  settled: boolean;
}

interface MockRun {
  timers: NodeJS.Timeout[];
  stopped: boolean;
}

const UNATTENDED_DENY =
  'Orbit runs this session unattended and cannot confirm this tool call. Choose an approach that does not need it, or explain what you need in your reply.';

export class SessionManager {
  private managedRuns = new Map<ID, ManagedRun>();
  private mockRuns = new Map<ID, MockRun>();
  private tickMs: number;

  constructor(
    private ctx: HubContext,
    private opts: SessionManagerOptions = {},
  ) {
    this.tickMs = opts.tickMs ?? 2000;
  }

  get managedEnabled(): boolean {
    return !!(this.opts.managed && this.opts.agentId && this.opts.environmentId);
  }

  private nowIso(): string {
    return this.ctx.now().toISOString();
  }

  private log(sessionId: ID, kind: SessionLogLine['kind'], text: string): void {
    const t = text.trim();
    if (!t) return;
    this.ctx.bus.sessionLog({ sessionId, kind, text: truncate(t, 2000) });
  }

  private setState(sessionId: ID, state: SessionState, patch: Partial<AgentSession> = {}): void {
    const run = this.managedRuns.get(sessionId) ?? this.mockRuns.get(sessionId);
    const current = this.ctx.store.get('sessions', sessionId);
    if (!current) return;
    // Once the user stopped it, it stays stopped.
    const next = run?.stopped || current.state === 'stopped' ? 'stopped' : state;
    this.ctx.store.patch('sessions', sessionId, { ...patch, state: next, updatedAt: this.nowIso() });
  }

  async start(input: { title: string; goal: string; commandId?: ID }): Promise<ID> {
    const now = this.nowIso();
    const row = this.ctx.store.put('sessions', {
      title: input.title,
      goal: input.goal,
      source: 'orbit',
      state: 'starting',
      recent: [],
      createdAt: now,
      updatedAt: now,
    });
    if (this.managedEnabled) {
      try {
        await this.startManaged(row.id, input.title, input.goal);
      } catch (err) {
        this.log(row.id, 'error', `Could not start the cloud session: ${errorMessage(err)}`);
        this.setState(row.id, 'error');
        throw err;
      }
    } else {
      this.startMock(row.id, input.goal);
    }
    return row.id;
  }

  async send(sessionId: ID, text: string): Promise<void> {
    const s = this.ctx.store.get('sessions', sessionId);
    if (!s) throw new Error('Session not found');
    if (s.externalId && this.managedEnabled && ENDED_STATES.includes(s.state)) {
      // Resuming a stopped/finished cloud session bills again: that needs a new, approved session.
      throw new Error('This session has ended. Start a new session (it needs approval) to continue.');
    }
    this.log(sessionId, 'user', text);
    if (s.externalId && this.managedEnabled) {
      const run = this.managedRuns.get(sessionId) ?? this.adopt(s);
      run.stopped = false;
      const events = [{ type: 'user.message' as const, content: [{ type: 'text' as const, text }] }];
      this.setState(sessionId, 'running');
      if (run.consuming) await this.opts.managed!.send(run.externalId, events);
      else await this.consume(run, events);
      return;
    }
    if (s.source !== 'orbit') {
      this.log(sessionId, 'status', 'This session runs outside Orbit — open it there to continue.');
      return;
    }
    this.mockReply(sessionId, text);
  }

  async stop(sessionId: ID): Promise<void> {
    const s = this.ctx.store.get('sessions', sessionId);
    if (!s) throw new Error('Session not found');
    const managed = this.managedRuns.get(sessionId) ?? (s.externalId && this.managedEnabled ? this.adopt(s) : undefined);
    if (managed) {
      managed.stopped = true;
      try {
        await this.opts.managed!.send(managed.externalId, [{ type: 'user.interrupt' }]);
      } catch (err) {
        this.log(sessionId, 'error', `Interrupt failed: ${errorMessage(err)}`);
      }
      // Let the consumer drain to idle; force-close it if it lingers.
      const t = setTimeout(() => managed.abort.abort(), 30_000);
      t.unref?.();
    }
    const mock = this.mockRuns.get(sessionId);
    if (mock) {
      mock.stopped = true;
      for (const t of mock.timers) clearTimeout(t);
      this.mockRuns.delete(sessionId);
    }
    this.ctx.store.patch('sessions', sessionId, { state: 'stopped', updatedAt: this.nowIso() });
    this.log(sessionId, 'status', 'Stopped');
  }

  dispose(): void {
    for (const r of this.managedRuns.values()) r.abort.abort();
    for (const r of this.mockRuns.values()) r.timers.forEach(clearTimeout);
    this.managedRuns.clear();
    this.mockRuns.clear();
  }

  // ───────────────────────────── Managed Agents ─────────────────────────────

  private adopt(s: AgentSession): ManagedRun {
    const run: ManagedRun = {
      orbitId: s.id,
      externalId: s.externalId!,
      abort: new AbortController(),
      consuming: false,
      seen: new Set(),
      stopped: s.state === 'stopped',
      settled: false,
    };
    this.managedRuns.set(s.id, run);
    return run;
  }

  private async startManaged(orbitId: ID, title: string, goal: string): Promise<void> {
    const api = this.opts.managed!;
    const created = await api.createSession({ agentId: this.opts.agentId!, environmentId: this.opts.environmentId!, title });
    this.ctx.store.patch('sessions', orbitId, {
      externalId: created.id,
      url: `https://platform.claude.com/workspaces/default/sessions/${created.id}`,
      updatedAt: this.nowIso(),
    });
    this.log(orbitId, 'status', 'Cloud session created — sending the goal');
    const run = this.adopt({ ...this.ctx.store.get('sessions', orbitId)!, externalId: created.id });
    await this.consume(run, [{ type: 'user.message', content: [{ type: 'text', text: goal }] }]);
  }

  /** Stream-first: open the stream, then send, then consume in the background. */
  private async consume(run: ManagedRun, toSend: Parameters<ManagedApi['send']>[1]): Promise<void> {
    const api = this.opts.managed!;
    if (run.abort.signal.aborted) run.abort = new AbortController();
    run.consuming = true;
    let stream: AsyncIterable<ManagedEvent>;
    try {
      stream = await api.openStream(run.externalId, run.abort.signal);
      run.settled = false;
      await api.send(run.externalId, toSend);
    } catch (err) {
      run.consuming = false;
      throw err;
    }
    void this.loop(run, stream);
  }

  private async loop(run: ManagedRun, first: AsyncIterable<ManagedEvent>): Promise<void> {
    const api = this.opts.managed!;
    const max = this.opts.maxReconnects ?? 5;
    const base = this.opts.reconnectBaseMs ?? 1000;
    let current: AsyncIterable<ManagedEvent> | undefined = first;
    let failures = 0;
    try {
      while (!run.abort.signal.aborted) {
        try {
          if (!current) {
            // Lossless reconnect: open the stream first, replay history, dedupe by id.
            current = await api.openStream(run.externalId, run.abort.signal);
            for await (const ev of api.history(run.externalId)) this.dispatch(run, ev);
            if (run.settled) break;
          }
          let ended = false;
          for await (const ev of current) {
            failures = 0;
            this.dispatch(run, ev);
            if (run.settled) {
              ended = true;
              break;
            }
          }
          if (ended) break;
          current = undefined; // stream closed without a terminal status → reconnect
        } catch (err) {
          if (run.abort.signal.aborted) break;
          failures++;
          current = undefined;
          if (failures > max) {
            this.log(run.orbitId, 'error', `Lost connection to the cloud session: ${errorMessage(err)}`);
            this.setState(run.orbitId, 'error');
            break;
          }
          this.log(run.orbitId, 'status', `Reconnecting (${failures}/${max})…`);
          await sleep(base * 2 ** (failures - 1), run.abort.signal);
        }
      }
    } finally {
      run.consuming = false;
    }
  }

  private dispatch(run: ManagedRun, ev: ManagedEvent): void {
    const evId = 'id' in ev && typeof ev.id === 'string' && ev.id ? ev.id : undefined;
    if (evId) {
      if (run.seen.has(evId)) {
        // Terminal checks still run for already-seen events.
        this.trackSettled(run, ev);
        return;
      }
      run.seen.add(evId);
    }
    this.handle(run, ev);
    this.trackSettled(run, ev);
  }

  private trackSettled(run: ManagedRun, ev: ManagedEvent): void {
    if (ev.type === 'session.status_terminated') run.settled = true;
    else if (ev.type === 'session.status_idle') run.settled = ev.stop_reason.type !== 'requires_action';
    else if (ev.type === 'session.status_running') run.settled = false;
  }

  /** Mirror one Managed Agents event into Orbit. Exported behaviour is covered by tests. */
  handle(run: ManagedRun, ev: ManagedEvent): void {
    const sid = run.orbitId;
    switch (ev.type) {
      case 'agent.message': {
        const text = ev.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
        const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
        for (const l of lines.slice(0, 20)) this.log(sid, 'text', l);
        if (lines.length > 20) this.log(sid, 'text', `… ${lines.length - 20} more lines`);
        break;
      }
      case 'agent.tool_use':
      case 'agent.mcp_tool_use': {
        this.log(sid, 'tool', `${ev.name} ${summarizeInput(ev.input)}`.trim());
        if (ev.evaluated_permission === 'ask') {
          // Nobody is watching the cloud sandbox in real time: deny, and tell the agent why.
          void this.opts.managed!
            .send(run.externalId, [{ type: 'user.tool_confirmation', tool_use_id: ev.id, result: 'deny', deny_message: UNATTENDED_DENY }])
            .catch((err) => this.log(sid, 'error', `Could not answer tool confirmation: ${errorMessage(err)}`));
          this.log(sid, 'status', `Denied ${ev.name} (needs confirmation; Orbit runs unattended)`);
        }
        break;
      }
      case 'agent.tool_result':
      case 'agent.mcp_tool_result': {
        const text = resultText(ev.content);
        this.log(sid, ev.is_error ? 'error' : 'tool_result', truncate(text || (ev.is_error ? 'Tool error' : 'ok'), 300));
        break;
      }
      case 'agent.custom_tool_use': {
        this.log(sid, 'tool', `${ev.name} (custom tool — not available)`);
        void this.opts.managed!
          .send(run.externalId, [
            {
              type: 'user.custom_tool_result',
              custom_tool_use_id: ev.id,
              is_error: true,
              content: [{ type: 'text', text: `Orbit does not implement the custom tool "${ev.name}".` }],
            },
          ])
          .catch((err) => this.log(sid, 'error', `Could not answer custom tool: ${errorMessage(err)}`));
        break;
      }
      case 'session.status_running':
        this.setState(sid, 'running');
        break;
      case 'session.status_rescheduled':
        this.log(sid, 'status', 'Retrying after a transient error…');
        break;
      case 'session.status_idle': {
        switch (ev.stop_reason.type) {
          case 'end_turn':
            this.setState(sid, 'idle');
            this.log(sid, 'status', run.stopped ? 'Interrupted' : 'Finished — send a message to continue');
            break;
          case 'requires_action':
            this.setState(sid, 'waiting');
            break;
          case 'budget_reached':
            this.setState(sid, 'waiting');
            this.log(sid, 'status', 'Paused: session budget reached');
            break;
          case 'retries_exhausted':
            this.setState(sid, 'error');
            this.log(sid, 'error', 'Stopped: retries exhausted');
            break;
          default:
            this.setState(sid, 'error');
            this.log(sid, 'error', `Stopped: ${ev.stop_reason.type}`);
        }
        break;
      }
      case 'session.status_terminated':
        this.setState(sid, 'done');
        this.log(sid, 'status', 'Session ended');
        break;
      case 'session.error':
        this.log(sid, 'error', ev.error.message || ev.error.type);
        break;
      case 'session.usage': {
        const amount = ev.usage.list_cost?.amount;
        if (amount !== undefined && amount !== null && ev.usage.list_cost?.currency === 'USD') {
          this.ctx.store.patch('sessions', sid, { costUsd: Number(amount) / 100, updatedAt: this.nowIso() });
        }
        break;
      }
      default:
        break;
    }
  }

  // ───────────────────────────── mock ─────────────────────────────

  private schedule(sessionId: ID, steps: Array<() => void>): void {
    const run = this.mockRuns.get(sessionId) ?? { timers: [], stopped: false };
    this.mockRuns.set(sessionId, run);
    steps.forEach((fn, i) => {
      const t = setTimeout(() => {
        if (run.stopped) return;
        fn();
      }, this.tickMs * (i + 1));
      t.unref?.();
      run.timers.push(t);
    });
  }

  private startMock(sessionId: ID, goal: string): void {
    const lines = mockScript(goal);
    const steps: Array<() => void> = [
      () => {
        this.setState(sessionId, 'running');
        this.log(sessionId, 'status', 'Planning…');
      },
      ...lines.map(([kind, text]) => () => this.log(sessionId, kind, text)),
      () => {
        this.setState(sessionId, 'done', { costUsd: 0 });
        this.mockRuns.delete(sessionId);
      },
    ];
    this.log(sessionId, 'status', 'Starting (demo mode — no cloud agent configured)');
    this.schedule(sessionId, steps);
  }

  private mockReply(sessionId: ID, text: string): void {
    this.setState(sessionId, 'running');
    this.schedule(sessionId, [
      () => this.log(sessionId, 'text', `Got it — adjusting: ${truncate(text, 120)}`),
      () => this.log(sessionId, 'tool', 'Re-running the affected scenario…'),
      () => {
        this.log(sessionId, 'text', 'Done: applied your note; results updated.');
        this.setState(sessionId, 'done');
        this.mockRuns.delete(sessionId);
      },
    ]);
  }
}

function summarizeInput(input: Record<string, unknown> | undefined): string {
  if (!input) return '';
  const cmd = input.command ?? input.cmd ?? input.path ?? input.file_path ?? input.url ?? input.query ?? input.pattern;
  if (typeof cmd === 'string') return truncate(cmd.replace(/\s+/g, ' '), 140);
  const json = JSON.stringify(input);
  return json === '{}' ? '' : truncate(json, 140);
}

function resultText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (b && typeof b === 'object' && 'text' in b && typeof (b as { text: unknown }).text === 'string' ? (b as { text: string }).text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Deterministic, plausible progress lines for the demo session. */
export function mockScript(goal: string): Array<[SessionLogLine['kind'], string]> {
  const g = goal.toLowerCase();
  const focusMatch = /\b(?:of|for|on)\s+(?:the\s+)?([^.,\n]{4,60})/i.exec(goal);
  const focus = focusMatch ? focusMatch[1].trim() : 'guest arrival flow';
  if (/\bbuild\b/.test(g)) {
    return [
      ['text', `Goal: ${truncate(goal.split('\n')[0], 140)}`],
      ['tool', 'Reading events, vendors and run-sheets from Orbit'],
      ['text', `Scaffolding ${focus}…`],
      ['tool', 'Writing components and wiring data'],
      ['tool', 'Running unit tests (12)…'],
      ['tool_result', '12/12 tests passed'],
      ['text', `Done: built ${focus}. Preview and notes are in the session.`],
    ];
  }
  return [
    ['text', `Goal: ${truncate(goal.split('\n')[0], 140)}`],
    ['tool', 'Reading events, vendors and run-sheets from Orbit'],
    ['text', `Writing simulation for ${focus}…`],
    ['tool', 'Running 3 scenarios…'],
    ['tool_result', 'Scenario 1/3 (everything on time): passed'],
    ['tool_result', 'Scenario 2/3 (key vendor 30 min late): passed with 1 warning — next slot slips 25 min'],
    ['tool_result', 'Scenario 3/3 (rain at 7 pm): passed — indoor fallback ready in 18 min'],
    ['text', 'Done: 3/3 scenarios passed, 1 warning (late-vendor buffer is thin). Recommend a 30-min buffer before the next headline slot.'],
  ];
}
