/**
 * Offline outbox: check-ins, walk-up registrations, typo fixes and print requests made while the
 * station is unreachable are persisted and replayed in order once it is back.
 *
 * - Walk-ups get a temporary id (`local-…`); when the registration replays, later operations that
 *   reference the temporary id are rewritten to the station's real id.
 * - A network/timeout failure stops the replay (try again later). A definitive rejection (4xx)
 *   moves the operation to `failed` so one bad record never blocks the queue.
 */
import type { KV } from './kv.ts';
import type { NewAttendee, Station } from './station.ts';
import { StationError } from './station.ts';
import type { Attendee } from './types.ts';

export type OutboxOp =
  | { kind: 'checkin'; ref: { id?: string; code?: string } }
  | { kind: 'register'; tempId: string; data: NewAttendee }
  | { kind: 'patch'; id: string; patch: Partial<Attendee> }
  | { kind: 'print'; attendeeId: string; template?: string; copies?: number; profileId?: string; requestId?: string };

export interface OutboxItem {
  seq: number;
  op: OutboxOp;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface ReplayResult {
  done: number;
  failed: number;
  remaining: number;
  stoppedOffline: boolean;
  /** temp id → real attendee */
  registered: Map<string, Attendee>;
}

const KEY = 'outbox';
const FAILED_KEY = 'outbox-failed';

export class Outbox {
  private items: OutboxItem[] = [];
  private failedItems: OutboxItem[] = [];
  private seq = 0;
  private loaded: Promise<void>;
  private running: Promise<ReplayResult> | null = null;
  private listeners = new Set<(n: number) => void>();

  constructor(private kv: KV) {
    this.loaded = this.load();
  }

  private async load() {
    this.items = (await this.kv.get<OutboxItem[]>(KEY)) ?? [];
    this.failedItems = (await this.kv.get<OutboxItem[]>(FAILED_KEY)) ?? [];
    this.seq = this.items.reduce((m, i) => Math.max(m, i.seq), 0);
  }

  private async persist() {
    await this.kv.set(KEY, this.items);
    await this.kv.set(FAILED_KEY, this.failedItems.slice(-200));
    for (const l of this.listeners) l(this.items.length);
  }

  onChange(fn: (pending: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async ready(): Promise<void> {
    await this.loaded;
  }

  get pending(): number {
    return this.items.length;
  }

  get failed(): readonly OutboxItem[] {
    return this.failedItems;
  }

  async list(): Promise<OutboxItem[]> {
    await this.loaded;
    return this.items.slice();
  }

  async add(op: OutboxOp): Promise<OutboxItem> {
    await this.loaded;
    const item: OutboxItem = { seq: ++this.seq, op, createdAt: new Date().toISOString(), attempts: 0 };
    this.items.push(item);
    await this.persist();
    return item;
  }

  /** Replay everything in order. Concurrent calls share one run. */
  replay(station: Station): Promise<ReplayResult> {
    if (!this.running) {
      this.running = this.doReplay(station).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async doReplay(station: Station): Promise<ReplayResult> {
    await this.loaded;
    const res: ReplayResult = { done: 0, failed: 0, remaining: 0, stoppedOffline: false, registered: new Map() };
    while (this.items.length) {
      const item = this.items[0]!;
      item.attempts++;
      try {
        await this.exec(station, item.op, res);
        this.items.shift();
        res.done++;
        await this.persist();
      } catch (e) {
        const err = e as Error;
        item.lastError = err.message;
        if (!(e instanceof StationError) || e.offline || e.code === 'auth' || (e.status >= 500 && item.attempts < 5)) {
          res.stoppedOffline = true;
          await this.persist();
          break;
        }
        this.items.shift();
        this.failedItems.push(item);
        res.failed++;
        await this.persist();
      }
    }
    res.remaining = this.items.length;
    return res;
  }

  private async exec(station: Station, op: OutboxOp, res: ReplayResult): Promise<void> {
    switch (op.kind) {
      case 'checkin':
        await station.checkin(op.ref);
        return;
      case 'register': {
        const a = await station.register({ ...op.data, clientId: op.tempId });
        res.registered.set(op.tempId, a);
        this.rewriteId(op.tempId, a.id);
        return;
      }
      case 'patch':
        await station.patchAttendee(op.id, op.patch);
        return;
      case 'print':
        await station.print({ attendeeId: op.attendeeId, template: op.template, copies: op.copies, profileId: op.profileId, requestId: op.requestId });
        return;
    }
  }

  /** Point queued operations that reference a temporary walk-up id at the real id. */
  private rewriteId(tempId: string, realId: string) {
    for (const it of this.items) {
      const op = it.op;
      if (op.kind === 'checkin' && op.ref.id === tempId) op.ref = { ...op.ref, id: realId };
      else if (op.kind === 'patch' && op.id === tempId) op.id = realId;
      else if (op.kind === 'print' && op.attendeeId === tempId) op.attendeeId = realId;
    }
  }

  async clearFailed(): Promise<void> {
    this.failedItems = [];
    await this.persist();
  }
}

let tempCounter = 0;
export function newTempId(): string {
  tempCounter = (tempCounter + 1) % 1e6;
  return `local-${Date.now().toString(36)}-${tempCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
