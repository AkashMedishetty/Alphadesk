/**
 * EventSource with our own reconnect policy. The browser's built-in retry gives up for good on an
 * HTTP error (e.g. the station restarting behind a proxy returns 502), and venue Wi-Fi drops often,
 * so we close and reopen ourselves with capped exponential backoff + jitter, and reset the backoff
 * after a connection has stayed healthy for a while.
 */

export interface EventSourceLike {
  onopen: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  addEventListener(type: string, fn: (ev: { data: string }) => void): void;
  close(): void;
  readyState?: number;
}

export interface ReconnectOptions {
  create?: (url: string) => EventSourceLike;
  onMessage: (type: string, data: unknown) => void;
  onStatus?: (connected: boolean) => void;
  /** Named events to listen for besides the default `message`. */
  events?: string[];
  minDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
  now?: () => number;
}

export const STATION_EVENT_NAMES = ['hello', 'job', 'printer', 'stats', 'attendee', 'settings', 'import', 'notice', 'checkin', 'registered'];

/** Backoff delay for attempt n (0-based): min * 2^n capped at max, with ±25 % jitter. */
export function backoffDelay(attempt: number, minMs: number, maxMs: number, rnd: number): number {
  const base = Math.min(maxMs, minMs * 2 ** Math.min(attempt, 20));
  const jitter = base * 0.25 * (rnd * 2 - 1);
  return Math.max(minMs / 2, Math.round(base + jitter));
}

export class ReconnectingEventSource {
  private es: EventSourceLike | null = null;
  private attempt = 0;
  private timer: unknown = null;
  private closed = false;
  private connected = false;
  private openedAt = 0;
  private readonly o: Required<Omit<ReconnectOptions, 'onStatus'>> & Pick<ReconnectOptions, 'onStatus'>;

  constructor(
    readonly url: string,
    opts: ReconnectOptions,
  ) {
    this.o = {
      create: opts.create ?? ((u: string) => new EventSource(u) as unknown as EventSourceLike),
      onMessage: opts.onMessage,
      onStatus: opts.onStatus,
      events: opts.events ?? STATION_EVENT_NAMES,
      minDelayMs: opts.minDelayMs ?? 1000,
      maxDelayMs: opts.maxDelayMs ?? 15000,
      random: opts.random ?? Math.random,
      setTimeout: opts.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: opts.clearTimeout ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)),
      now: opts.now ?? (() => Date.now()),
    };
    this.open();
  }

  get attempts(): number {
    return this.attempt;
  }

  private setConnected(c: boolean) {
    if (c !== this.connected) {
      this.connected = c;
      this.o.onStatus?.(c);
    }
  }

  private open() {
    if (this.closed) return;
    let es: EventSourceLike;
    try {
      es = this.o.create(this.url);
    } catch {
      this.schedule();
      return;
    }
    this.es = es;
    const handle = (type: string) => (ev: { data: string }) => {
      let data: unknown = ev.data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        /* keep raw string */
      }
      this.o.onMessage(type, data);
    };
    es.onopen = () => {
      this.openedAt = this.o.now();
      this.setConnected(true);
    };
    es.onmessage = handle('message');
    for (const name of this.o.events) es.addEventListener(name, handle(name));
    es.onerror = () => {
      // Healthy for > 30 s before failing → start backoff from scratch.
      if (this.connected && this.o.now() - this.openedAt > 30000) this.attempt = 0;
      this.setConnected(false);
      es.close();
      if (this.es === es) this.es = null;
      this.schedule();
    };
  }

  private schedule() {
    if (this.closed || this.timer !== null) return;
    const delay = backoffDelay(this.attempt, this.o.minDelayMs, this.o.maxDelayMs, this.o.random());
    this.attempt++;
    this.timer = this.o.setTimeout(() => {
      this.timer = null;
      this.open();
    }, delay);
  }

  /** Reconnect now (e.g. when the browser reports it is back online). */
  kick() {
    if (this.closed || this.connected) return;
    if (this.timer !== null) {
      this.o.clearTimeout(this.timer);
      this.timer = null;
    }
    this.es?.close();
    this.open();
  }

  close() {
    this.closed = true;
    if (this.timer !== null) this.o.clearTimeout(this.timer);
    this.timer = null;
    this.es?.close();
    this.es = null;
    this.setConnected(false);
  }
}
