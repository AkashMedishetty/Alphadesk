import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { Command, CommandStep, ID, SessionLogLine } from '../../../shared/protocol.ts';
import type { Bus } from '../context.ts';
import type { Realtime } from './realtime.ts';
import type { SqliteStore } from './store.ts';

const TERMINAL: Command['state'][] = ['done', 'error'];
const RECENT_LINES = 6;
const RECENT_MAX_CHARS = 240;

/**
 * Streaming bus. command.delta is broadcast on every call; the appended answer is persisted
 * on a short throttle (and always flushed before any step/state change so ordering holds).
 */
export class BusImpl implements Bus {
  private pending = new Map<ID, string>();
  private timer: NodeJS.Timeout | undefined;
  private insertLog: StatementSync;
  private selectLog: StatementSync;
  private selectLogAfter: StatementSync;

  constructor(
    private store: SqliteStore,
    private realtime: Realtime,
    db: DatabaseSync,
    private now: () => Date = () => new Date(),
    private flushMs = 250,
  ) {
    this.insertLog = db.prepare('INSERT INTO session_log (session_id, at, kind, text) VALUES (?, ?, ?, ?)');
    this.selectLog = db.prepare(
      'SELECT session_id, at, kind, text FROM (SELECT * FROM session_log WHERE session_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq',
    );
    this.selectLogAfter = db.prepare(
      'SELECT session_id, at, kind, text FROM session_log WHERE session_id = ? AND at > ? ORDER BY seq LIMIT ?',
    );
  }

  commandDelta(commandId: ID, text: string): void {
    if (!text) return;
    this.realtime.broadcast({ t: 'command.delta', id: commandId, text });
    this.pending.set(commandId, (this.pending.get(commandId) ?? '') + text);
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.flush();
      }, this.flushMs);
      this.timer.unref?.();
    }
  }

  /** Persist buffered answer text (all commands, or one). */
  flush(commandId?: ID): void {
    const ids = commandId ? [commandId] : [...this.pending.keys()];
    for (const id of ids) {
      const buf = this.pending.get(id);
      if (buf === undefined) continue;
      this.pending.delete(id);
      const cmd = this.store.get('commands', id);
      if (cmd) this.store.patchQuiet('commands', id, { answer: cmd.answer + buf });
    }
    if (this.pending.size === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  commandStep(commandId: ID, step: Omit<CommandStep, 'at'>): void {
    this.flush(commandId);
    const cmd = this.store.get('commands', commandId);
    if (!cmd) return;
    const full: CommandStep = { ...step, at: this.now().toISOString() };
    this.store.patch('commands', commandId, { steps: [...cmd.steps, full] });
  }

  setCommandState(commandId: ID, state: Command['state'], patch: Partial<Command> = {}): void {
    this.flush(commandId);
    const cmd = this.store.get('commands', commandId);
    if (!cmd) return;
    const next: Partial<Command> = { ...patch, state };
    if (TERMINAL.includes(state) && !cmd.finishedAt && !patch.finishedAt) next.finishedAt = this.now().toISOString();
    this.store.patch('commands', commandId, next);
  }

  /**
   * Persists the line, sends session.log to subscribers, and keeps the session card's
   * `recent` (last few lines) + updatedAt current.
   */
  sessionLog(input: Omit<SessionLogLine, 'at'> & { at?: string }): void {
    const line: SessionLogLine = {
      sessionId: input.sessionId,
      at: input.at ?? this.now().toISOString(),
      kind: input.kind,
      text: input.text,
    };
    this.insertLog.run(line.sessionId, line.at, line.kind, line.text);
    this.realtime.toSessionSubscribers(line.sessionId, { t: 'session.log', line });
    const session = this.store.get('sessions', line.sessionId);
    if (session && line.text.trim()) {
      const short = line.text.length > RECENT_MAX_CHARS ? line.text.slice(0, RECENT_MAX_CHARS - 1) + '…' : line.text;
      const recent = [...session.recent, short].slice(-RECENT_LINES);
      this.store.patch('sessions', line.sessionId, { recent });
    }
  }

  getSessionLog(sessionId: ID, after?: string, limit = 1000): SessionLogLine[] {
    const rows = (
      after ? this.selectLogAfter.all(sessionId, after, limit) : this.selectLog.all(sessionId, limit)
    ) as Array<{ session_id: string; at: string; kind: SessionLogLine['kind']; text: string }>;
    return rows.map((r) => ({ sessionId: r.session_id, at: r.at, kind: r.kind, text: r.text }));
  }

  dispose(): void {
    this.flush();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
