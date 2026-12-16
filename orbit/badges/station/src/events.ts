/** In-process event bus + Server-Sent Events endpoint (`GET /api/events`). */
import type { IncomingMessage, ServerResponse } from 'node:http';

export type StationEventType = 'hello' | 'job' | 'printer' | 'stats' | 'attendee' | 'settings' | 'notice' | 'import';

export interface StationEvent {
  type: StationEventType;
  data: unknown;
}

type Listener = (e: StationEvent) => void;

export class EventBus {
  private listeners = new Set<Listener>();
  private clients = new Set<ServerResponse>();
  private seq = 0;
  private heartbeat: NodeJS.Timeout | null = null;

  private heartbeatMs: number;

  constructor(heartbeatMs = 15_000) {
    this.heartbeatMs = heartbeatMs;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(type: StationEventType, data: unknown): void {
    const e = { type, data };
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken listener must not break the emitter */
      }
    }
    if (this.clients.size === 0) return;
    const frame = `id: ${++this.seq}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) res.write(frame);
  }

  get clientCount(): number {
    return this.clients.size;
  }

  /** Attach an SSE client. `hello` is sent immediately with the initial payload. */
  attach(req: IncomingMessage, res: ServerResponse, hello: unknown, extraHeaders: Record<string, string> = {}): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      ...extraHeaders,
    });
    res.write(`retry: 3000\nid: ${this.seq}\nevent: hello\ndata: ${JSON.stringify(hello)}\n\n`);
    req.socket.setKeepAlive(true);
    req.socket.setNoDelay(true);
    this.clients.add(res);
    const done = () => this.clients.delete(res);
    req.on('close', done);
    res.on('close', done);
    if (!this.heartbeat && this.heartbeatMs > 0) {
      this.heartbeat = setInterval(() => {
        for (const c of this.clients) c.write(`: ping ${Date.now()}\n\n`);
      }, this.heartbeatMs);
      this.heartbeat.unref();
    }
  }

  /** Close all SSE streams (shutdown). */
  closeAll(): void {
    for (const c of this.clients) {
      try {
        c.end();
      } catch {
        /* ignore */
      }
    }
    this.clients.clear();
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}
