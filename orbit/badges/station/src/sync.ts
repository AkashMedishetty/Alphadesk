/**
 * Pull sync from the agency's on-site software (NAT-safe: the station calls out).
 *   GET {sourceUrl}/orbit/attendees?updated_since=&cursor=&limit=500 → {items, next_cursor?, server_time}
 *   GET {sourceUrl}/orbit/print-requests?after=<cursor>              → {items:[{requestId, code|attendee, …}], next_cursor}
 * Print requests are idempotent by requestId; results go back via the print.done / print.failed webhooks.
 */
import { type AttendeeInput, type Attendees, cleanInput, normaliseCode } from './attendees.ts';
import type { EventBus } from './events.ts';
import type { Logger } from './log.ts';
import type { StationService } from './service.ts';
import type { Settings } from './settings.ts';
import { errorMessage, nowIso } from './util.ts';
import type { Webhooks } from './webhooks.ts';

const K_SINCE = 'sync.attendeesSince';
const K_PRINT_CURSOR = 'sync.printCursor';
const K_STATUS = 'sync.status';

export interface SyncResult {
  attendees: { fetched: number; inserted: number; updated: number; deleted: number; pages: number };
  printRequests: { fetched: number; queued: number; duplicates: number; errors: string[] };
}

export interface SyncStatus {
  enabled: boolean;
  lastRunAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  attendeesSince: string | null;
  printCursor: string | null;
}

export class SourceSync {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<SyncResult> | null = null;
  private readonly fetchFn: typeof fetch;

  private d: { settings: Settings; attendees: Attendees; service: StationService; webhooks: Webhooks; bus: EventBus; log: Logger; fetch?: typeof fetch };

  constructor(
    d: { settings: Settings; attendees: Attendees; service: StationService; webhooks: Webhooks; bus: EventBus; log: Logger; fetch?: typeof fetch }) {
    this.d = d;
    this.fetchFn = d.fetch ?? fetch;
  }

  status(): SyncStatus {
    const s = this.d.settings.getRaw<Partial<SyncStatus>>(K_STATUS, {});
    return {
      enabled: !!this.d.settings.get('sourceUrl'),
      lastRunAt: s.lastRunAt ?? null,
      lastOkAt: s.lastOkAt ?? null,
      lastError: s.lastError ?? null,
      attendeesSince: this.d.settings.getRaw<string | null>(K_SINCE, null),
      printCursor: this.d.settings.getRaw<string | null>(K_PRINT_CURSOR, null),
    };
  }

  /** Forget cursors (full re-sync on next run). */
  reset(): void {
    this.d.settings.deleteRaw(K_SINCE);
    this.d.settings.deleteRaw(K_PRINT_CURSOR);
  }

  start(): void {
    this.stop();
    const tick = () => {
      if (this.d.settings.get('sourceUrl')) void this.syncNow().catch(() => undefined);
      this.timer = setTimeout(tick, this.d.settings.get('pullIntervalS') * 1000);
      this.timer.unref();
    };
    this.timer = setTimeout(tick, 1000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Run one sync (concurrent callers share the in-flight run). */
  syncNow(): Promise<SyncResult> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async get(path: string, params: Record<string, string | undefined>): Promise<Record<string, unknown>> {
    const base = this.d.settings.get('sourceUrl').replace(/\/+$/, '');
    const u = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
    const token = this.d.settings.get('sourceToken');
    const res = await this.fetchFn(u, {
      headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), 'user-agent': 'OrbitBadgeStation/1.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    const body = (await res.json()) as unknown;
    if (!body || typeof body !== 'object' || !Array.isArray((body as { items?: unknown }).items)) throw new Error(`${path}: response has no items[]`);
    return body as Record<string, unknown>;
  }

  private async run(): Promise<SyncResult> {
    const result: SyncResult = {
      attendees: { fetched: 0, inserted: 0, updated: 0, deleted: 0, pages: 0 },
      printRequests: { fetched: 0, queued: 0, duplicates: 0, errors: [] },
    };
    const status: Partial<SyncStatus> = { ...this.d.settings.getRaw<Partial<SyncStatus>>(K_STATUS, {}), lastRunAt: nowIso() };
    if (!this.d.settings.get('sourceUrl')) return result;
    try {
      await this.pullAttendees(result);
      if (this.d.settings.get('printRequestsPull')) await this.pullPrintRequests(result);
      status.lastOkAt = nowIso();
      status.lastError = null;
    } catch (e) {
      status.lastError = errorMessage(e);
      this.d.log.warn('source sync failed (keeping the last good list)', { error: status.lastError });
      this.d.settings.setRaw(K_STATUS, status);
      throw e;
    }
    this.d.settings.setRaw(K_STATUS, status);
    if (result.attendees.inserted + result.attendees.updated + result.attendees.deleted > 0) {
      this.d.bus.emit('import', { source: 'sync', ...result.attendees });
      this.d.service.emitStats();
    }
    return result;
  }

  private async pullAttendees(r: SyncResult): Promise<void> {
    const since = this.d.settings.getRaw<string | null>(K_SINCE, null) ?? undefined;
    let cursor: string | undefined;
    let serverTime: string | undefined;
    for (let page = 0; page < 500; page++) {
      const body = await this.get('/orbit/attendees', { updated_since: since, cursor, limit: '500' });
      if (page === 0 && typeof body.server_time === 'string') serverTime = body.server_time;
      r.attendees.pages++;
      const upserts: AttendeeInput[] = [];
      for (const it of body.items as unknown[]) {
        r.attendees.fetched++;
        if (!it || typeof it !== 'object') continue;
        const o = it as Record<string, unknown>;
        try {
          const code = normaliseCode(o.code);
          if (!code) continue;
          if (o.deleted === true) {
            if (this.d.attendees.softDelete(code)) r.attendees.deleted++;
            continue;
          }
          upserts.push({ ...cleanInput(o), code });
        } catch (e) {
          this.d.log.warn('skipping bad attendee from source', { error: errorMessage(e) });
        }
      }
      if (upserts.length) {
        const res = this.d.attendees.bulkUpsert(upserts, 'sync');
        r.attendees.inserted += res.inserted;
        r.attendees.updated += res.updated;
      }
      const next = typeof body.next_cursor === 'string' && body.next_cursor ? body.next_cursor : undefined;
      if (!next || next === cursor) break;
      cursor = next;
    }
    // only advance once every page was applied; server_time from the first page avoids missing edits made mid-sync
    if (serverTime) this.d.settings.setRaw(K_SINCE, serverTime);
  }

  private async pullPrintRequests(r: SyncResult): Promise<void> {
    let cursor = this.d.settings.getRaw<string | null>(K_PRINT_CURSOR, null) ?? undefined;
    for (let page = 0; page < 50; page++) {
      const body = await this.get('/orbit/print-requests', { after: cursor });
      for (const it of body.items as unknown[]) {
        r.printRequests.fetched++;
        if (!it || typeof it !== 'object') continue;
        const o = it as Record<string, unknown>;
        try {
          if (typeof o.requestId !== 'string' || !o.requestId) throw new Error('print request without requestId');
          const res = this.d.service.printRequest(o, 'sync');
          if (res.duplicate) r.printRequests.duplicates++;
          else r.printRequests.queued++;
        } catch (e) {
          const msg = `${typeof o.requestId === 'string' ? o.requestId : '?'}: ${errorMessage(e)}`;
          r.printRequests.errors.push(msg);
          // tell their software it failed so it doesn't wait forever
          if (typeof o.requestId === 'string')
            this.d.webhooks.emit('print.failed', { attendee: o.attendee ?? (o.code ? { code: o.code } : null), job: { error: errorMessage(e) }, requestId: o.requestId });
        }
      }
      const next = typeof body.next_cursor === 'string' && body.next_cursor ? body.next_cursor : undefined;
      if (next) this.d.settings.setRaw(K_PRINT_CURSOR, next);
      if (!next || next === cursor || (body.items as unknown[]).length === 0) break;
      cursor = next;
    }
  }
}
