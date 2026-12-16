/**
 * Batch pre-printing controller: sends print requests for a list of attendees one by one (the
 * station queues them; we keep ≤ `concurrency` in flight so pausing stops the printer quickly),
 * with pause/resume/cancel, per-item retry on transient errors and progress callbacks.
 * Items are whatever the caller sends per request — the Batch screen uses one item per sheet
 * (a group of attendees laid out by the station's batch endpoint).
 */

export interface BatchItem {
  id: string;
  label: string;
  /** Attendee ids printed by this item (one sheet). */
  ids?: string[];
}

export type BatchStatus = 'idle' | 'running' | 'paused' | 'done' | 'canceled';

export interface BatchProgress {
  status: BatchStatus;
  total: number;
  sent: number;
  failed: number;
  current: string | null;
  errors: Array<{ id: string; label: string; error: string }>;
}

export interface BatchOptions {
  send: (item: BatchItem) => Promise<unknown>;
  onProgress?: (p: BatchProgress) => void;
  concurrency?: number;
  /** Retries for errors where isTransient() is true. */
  retries?: number;
  isTransient?: (e: unknown) => boolean;
  delay?: (ms: number) => Promise<void>;
}

export class BatchRunner {
  private queue: BatchItem[];
  private p: BatchProgress;
  private inFlight = 0;
  private wake: (() => void) | null = null;
  private finished: Promise<BatchProgress>;
  private resolveFinished!: (p: BatchProgress) => void;

  constructor(
    items: BatchItem[],
    private o: BatchOptions,
  ) {
    this.queue = items.slice();
    this.p = { status: 'idle', total: items.length, sent: 0, failed: 0, current: null, errors: [] };
    this.finished = new Promise((r) => (this.resolveFinished = r));
  }

  get progress(): BatchProgress {
    return { ...this.p, errors: this.p.errors.slice() };
  }

  private emit() {
    this.o.onProgress?.(this.progress);
  }

  start(): Promise<BatchProgress> {
    if (this.p.status === 'idle') {
      this.p.status = this.queue.length ? 'running' : 'done';
      this.emit();
      if (this.p.status === 'done') this.resolveFinished(this.progress);
      else void this.run();
    }
    return this.finished;
  }

  pause(): void {
    if (this.p.status === 'running') {
      this.p.status = 'paused';
      this.emit();
    }
  }

  resume(): void {
    if (this.p.status === 'paused') {
      this.p.status = 'running';
      this.emit();
      this.wake?.();
    }
  }

  cancel(): void {
    if (this.p.status === 'running' || this.p.status === 'paused') {
      this.p.status = 'canceled';
      this.queue = [];
      this.emit();
      this.wake?.();
    }
  }

  private async run() {
    const conc = Math.max(1, this.o.concurrency ?? 1);
    const workers = Array.from({ length: conc }, () => this.worker());
    await Promise.all(workers);
    if (this.p.status === 'running') this.p.status = 'done';
    this.p.current = null;
    this.emit();
    this.resolveFinished(this.progress);
  }

  private async worker() {
    for (;;) {
      while (this.p.status === 'paused') await new Promise<void>((r) => (this.wake = r));
      if (this.p.status !== 'running') return;
      const item = this.queue.shift();
      if (!item) return;
      this.inFlight++;
      this.p.current = item.label;
      this.emit();
      let attempt = 0;
      for (;;) {
        try {
          await this.o.send(item);
          this.p.sent++;
          break;
        } catch (e) {
          const transient = this.o.isTransient?.(e) ?? false;
          if (transient && attempt < (this.o.retries ?? 2)) {
            attempt++;
            await (this.o.delay ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(500 * 2 ** attempt);
            continue;
          }
          this.p.failed++;
          this.p.errors.push({ id: item.id, label: item.label, error: (e as Error)?.message ?? String(e) });
          break;
        }
      }
      this.inFlight--;
      this.emit();
    }
  }
}
