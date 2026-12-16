/**
 * Outbound webhooks to the agency's software: persisted outbox, at-least-once delivery with exponential retry
 * (survives restarts), signed `X-Orbit-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.ts';
import type { Logger } from './log.ts';
import type { Settings } from './settings.ts';
import { newId, nowIso } from './util.ts';

export type WebhookType = 'checkin' | 'registered' | 'print.queued' | 'print.done' | 'print.failed' | 'attendee.updated';

export const WEBHOOK_TYPES: WebhookType[] = ['checkin', 'registered', 'print.queued', 'print.done', 'print.failed', 'attendee.updated'];

export interface WebhookPayload {
  id: string;
  type: WebhookType;
  at: string;
  station: string;
  attendee: unknown;
  job?: unknown;
  requestId?: string;
}

export function signWebhook(secret: string, body: string, unixTime = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac('sha256', secret).update(`${unixTime}.${body}`).digest('hex');
  return `t=${unixTime},v1=${v1}`;
}

/** Receiver-side verification (also used in docs/tests). Rejects > `toleranceS` clock skew. */
export function verifyWebhookSignature(secret: string, header: string | undefined, body: string, toleranceS = 300, nowS = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || Math.abs(nowS - t) > toleranceS) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${body}`).digest('hex'));
  const got = Buffer.from(parts.v1);
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface WebhooksOptions {
  fetch?: typeof fetch;
  /** First retry delay (ms); doubles each attempt up to 1 h. Default 5000. */
  retryBaseMs?: number;
  maxAttempts?: number;
  /** Outbox scan interval (ms). Default 2000. */
  tickMs?: number;
  timeoutMs?: number;
}

interface OutboxRow {
  id: string;
  type: string;
  payload: string;
  attempts: number;
  next_attempt_at: string;
}

export class Webhooks {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = true;
  private readonly fetchFn: typeof fetch;

  private db: Db;
  private settings: Settings;
  private log: Logger;
  private o: WebhooksOptions;

  constructor(
    db: Db,
    settings: Settings,
    log: Logger,
    o: WebhooksOptions = {}) {
    this.db = db;
    this.settings = settings;
    this.log = log;
    this.o = o;
    this.fetchFn = o.fetch ?? fetch;
  }

  /** Queue an event (no-op when no webhook URL is configured). */
  emit(type: WebhookType, data: { attendee: unknown; job?: unknown; requestId?: string | null }): WebhookPayload | null {
    if (!this.settings.get('webhookUrl')) return null;
    const payload: WebhookPayload = {
      id: newId(),
      type,
      at: nowIso(),
      station: this.settings.get('stationName'),
      attendee: data.attendee ?? null,
    };
    if (data.job !== undefined) payload.job = data.job;
    if (data.requestId) payload.requestId = data.requestId;
    this.db.run(
      'INSERT INTO webhook_outbox(id, type, payload, attempts, next_attempt_at, created_at) VALUES(?,?,?,?,?,?)',
      payload.id,
      type,
      JSON.stringify(payload),
      0,
      payload.at,
      payload.at,
    );
    if (!this.stopped) setImmediate(() => void this.flush());
    return payload;
  }

  start(): void {
    this.stopped = false;
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.o.tickMs ?? 2000);
    this.timer.unref();
    setImmediate(() => void this.flush());
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  stats(): { pending: number; delivered: number; dead: number; lastError: string | null } {
    const r = this.db.get<{ pending: number; delivered: number; dead: number }>(
      `SELECT SUM(delivered_at IS NULL AND dead_at IS NULL) AS pending, SUM(delivered_at IS NOT NULL) AS delivered, SUM(dead_at IS NOT NULL) AS dead FROM webhook_outbox`,
    );
    const e = this.db.get<{ last_error: string | null }>('SELECT last_error FROM webhook_outbox WHERE last_error IS NOT NULL ORDER BY next_attempt_at DESC LIMIT 1');
    return { pending: Number(r?.pending ?? 0), delivered: Number(r?.delivered ?? 0), dead: Number(r?.dead ?? 0), lastError: e?.last_error ?? null };
  }

  /** Deliver everything that is due. Safe to call concurrently (one run at a time). */
  async flush(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let sent = 0;
    try {
      for (let guard = 0; guard < 100; guard++) {
        const url = this.settings.get('webhookUrl');
        if (!url) break;
        const row = this.db.get<OutboxRow>(
          'SELECT id, type, payload, attempts, next_attempt_at FROM webhook_outbox WHERE delivered_at IS NULL AND dead_at IS NULL AND next_attempt_at <= ? ORDER BY created_at LIMIT 1',
          nowIso(),
        );
        if (!row) break;
        const ok = await this.deliver(url, row);
        if (ok) sent++;
        else break; // receiver down: don't hammer it with the rest of the backlog this tick
      }
    } finally {
      this.running = false;
    }
    return sent;
  }

  private async deliver(url: string, row: OutboxRow): Promise<boolean> {
    const secret = this.settings.get('webhookSecret');
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'OrbitBadgeStation/1.0',
      'x-orbit-event': row.type,
      'x-orbit-delivery': row.id,
    };
    if (secret) headers['x-orbit-signature'] = signWebhook(secret, row.payload);
    let error: string | null = null;
    try {
      const res = await this.fetchFn(url, { method: 'POST', headers, body: row.payload, signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000) });
      await res.arrayBuffer().catch(() => undefined);
      if (res.ok) {
        this.db.run('UPDATE webhook_outbox SET delivered_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?', nowIso(), row.id);
        return true;
      }
      error = `HTTP ${res.status}`;
    } catch (e) {
      error = (e as Error).message;
    }
    const attempts = Number(row.attempts) + 1;
    const max = this.o.maxAttempts ?? 15;
    if (attempts >= max) {
      this.db.run('UPDATE webhook_outbox SET attempts = ?, last_error = ?, dead_at = ? WHERE id = ?', attempts, error, nowIso(), row.id);
      this.log.warn('webhook gave up', { id: row.id, type: row.type, error });
    } else {
      const delay = Math.min(3_600_000, (this.o.retryBaseMs ?? 5000) * 2 ** (attempts - 1));
      this.db.run('UPDATE webhook_outbox SET attempts = ?, last_error = ?, next_attempt_at = ? WHERE id = ?', attempts, error, new Date(Date.now() + delay).toISOString(), row.id);
      this.log.debug('webhook delivery failed, will retry', { id: row.id, attempts, delayMs: delay, error });
    }
    return false;
  }

  /** Re-queue dead / failed deliveries now (staff "retry webhooks"). */
  retryAll(): number {
    return this.db.run('UPDATE webhook_outbox SET dead_at = NULL, next_attempt_at = ? WHERE delivered_at IS NULL', nowIso()).changes;
  }

  /** Drop delivered rows older than `days`. */
  prune(days = 14): number {
    return this.db.run('DELETE FROM webhook_outbox WHERE delivered_at IS NOT NULL AND delivered_at < ?', new Date(Date.now() - days * 86_400_000).toISOString()).changes;
  }
}
