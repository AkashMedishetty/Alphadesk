/**
 * Google: OAuth2 refresh-token auth (cached access token), Gmail (send, search, INBOX poller)
 * and Google Calendar (list, create).
 *
 * Scopes needed on the refresh token: https://www.googleapis.com/auth/gmail.modify and
 * https://www.googleapis.com/auth/calendar.events (get one with src/integrations/google-auth-cli.ts).
 */
import type { ID } from '../../../shared/protocol.ts';
import type { Config, HubContext, IntegrationRegistry } from '../context.ts';
import { IntegrationError, isRecord, readJson, redact, requestWithRetry, str, type HttpDeps, type RequestOptions } from './http.ts';
import { findVendorByEmail, soleUpcomingEventFor } from './linking.ts';
import { base64url, buildRfc2822, extractPlainText, header } from './mime.ts';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GMAIL_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const CALENDAR_BASE = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.events'];

export const GMAIL_CURSOR_KV = 'google:gmail:cursor';
export const GMAIL_SEEN_KV = 'google:gmail:seen';
const SEEN_CAP = 500;
const MAX_BODY = 10_000;
/** Refresh this long before the token actually expires. */
const EXPIRY_SKEW_MS = 60_000;

type GoogleConfig = NonNullable<Config['google']>;
type EmailApi = NonNullable<IntegrationRegistry['email']>;
type CalendarApi = NonNullable<IntegrationRegistry['calendar']>;

export interface GmailCursor {
  historyId?: string;
  /** ms since epoch of the newest ingested message (fallback when history is unavailable). */
  lastInternalDate?: number;
}

// ───────────────────────────── OAuth ─────────────────────────────

export class GoogleAuth {
  private cached?: { token: string; expiresAt: number };
  private inflight?: Promise<string>;
  constructor(
    private readonly cfg: GoogleConfig,
    private readonly http: HttpDeps,
    private readonly now: () => Date,
  ) {}

  /** Returns a valid access token, refreshing (once, even under concurrency) when missing or near expiry. */
  async accessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt - EXPIRY_SKEW_MS > this.now().getTime()) return this.cached.token;
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = undefined;
    });
    return this.inflight;
  }

  invalidate(): void {
    this.cached = undefined;
  }

  /** The current access token (if any) — only for redaction. */
  currentToken(): string | undefined {
    return this.cached?.token;
  }

  private async refresh(): Promise<string> {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      refresh_token: this.cfg.refreshToken,
    });
    const res = await requestWithRetry(this.http, GOOGLE_TOKEN_URL, {
      method: 'POST',
      service: 'Google OAuth',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      retryNetworkErrors: true, // refreshing is idempotent
    });
    const body = await readJson(res);
    if (!res.ok || !isRecord(body) || !str(body.access_token)) {
      const code = isRecord(body) ? str(body.error) : undefined;
      const desc = isRecord(body) ? str(body.error_description) : undefined;
      const hint =
        code === 'invalid_grant'
          ? ' The refresh token was revoked or expired (apps in "Testing" mode issue 7-day tokens). Re-run google-auth-cli and update GOOGLE_REFRESH_TOKEN.'
          : '';
      throw new IntegrationError(
        'Google OAuth',
        redact(`Google token refresh failed (HTTP ${res.status}${code ? `, ${code}` : ''}${desc ? `: ${desc}` : ''}).${hint}`, this.http.secrets()),
        { status: res.status, code },
      );
    }
    const token = str(body.access_token)!;
    const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 3600;
    this.cached = { token, expiresAt: this.now().getTime() + expiresIn * 1000 };
    return token;
  }
}

/** Authenticated Google API call: retries once with a fresh token on 401, throws IntegrationError on non-2xx. */
async function googleCall(
  auth: GoogleAuth,
  http: HttpDeps,
  service: string,
  url: string,
  opts: Omit<RequestOptions, 'service'> = {},
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const token = await auth.accessToken();
    const res = await requestWithRetry(http, url, {
      ...opts,
      service,
      headers: { ...(opts.headers ?? {}), authorization: `Bearer ${token}` },
    });
    if (res.status === 401 && attempt === 0) {
      await res.body?.cancel().catch(() => undefined);
      auth.invalidate();
      continue;
    }
    const body = await readJson(res);
    if (!res.ok) {
      const err = isRecord(body) && isRecord(body.error) ? body.error : undefined;
      const msg = str(err?.message) ?? (typeof body === 'string' ? body.slice(0, 300) : `HTTP ${res.status}`);
      const hint =
        res.status === 403 && /insufficient|scope/i.test(msg)
          ? ' The refresh token is missing a scope — re-run google-auth-cli (needs gmail.modify and calendar.events).'
          : '';
      throw new IntegrationError(service, redact(`${service} API error ${res.status}: ${msg}${hint}`, http.secrets()), {
        status: res.status,
      });
    }
    return body;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ───────────────────────────── Gmail ─────────────────────────────

export interface GmailModule {
  api: EmailApi & { enabled: true };
  /** One poll cycle: ingest new INBOX messages since the stored cursor. Returns new inbox ids. */
  pollOnce(): Promise<ID[]>;
}

export function createGmail(ctx: HubContext, auth: GoogleAuth, http: HttpDeps, onInbound: (id: ID) => void): GmailModule {
  const call = (url: string, opts?: Omit<RequestOptions, 'service'>) => googleCall(auth, http, 'Gmail', url, opts);

  async function getMessage(id: string, format: 'full' | 'metadata'): Promise<Record<string, unknown>> {
    const q =
      format === 'metadata'
        ? '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To'
        : '?format=full';
    const body = await call(`${GMAIL_BASE}/messages/${encodeURIComponent(id)}${q}`);
    if (!isRecord(body)) throw new IntegrationError('Gmail', `Gmail returned an unexpected message for ${id}`);
    return body;
  }

  async function listIds(q: string, max: number): Promise<Array<{ id: string; threadId?: string }>> {
    const params = new URLSearchParams({ q, maxResults: String(Math.min(Math.max(max, 1), 100)) });
    const body = await call(`${GMAIL_BASE}/messages?${params}`);
    const msgs = isRecord(body) && Array.isArray(body.messages) ? body.messages : [];
    return msgs.filter(isRecord).flatMap((m) => (str(m.id) ? [{ id: str(m.id)!, threadId: str(m.threadId) }] : []));
  }

  function seen(): string[] {
    return ctx.store.kv.get<string[]>(GMAIL_SEEN_KV) ?? [];
  }
  function markSeen(ids: string[]): void {
    if (ids.length === 0) return;
    const all = [...seen(), ...ids];
    ctx.store.kv.set(GMAIL_SEEN_KV, all.slice(-SEEN_CAP));
  }

  function ingest(m: Record<string, unknown>): ID | undefined {
    const labels = Array.isArray(m.labelIds) ? (m.labelIds as unknown[]) : [];
    if (labels.includes('DRAFT') || labels.includes('SENT') || labels.includes('SPAM')) return undefined;
    const gid = str(m.id);
    if (!gid) return undefined;
    if (ctx.store.list('inbox', { channel: 'email', externalId: gid }).length > 0) return undefined;
    const payload = m.payload;
    const from = header(payload, 'From') ?? '(unknown sender)';
    const subject = header(payload, 'Subject');
    const to = header(payload, 'To');
    let body = extractPlainText(payload) ?? str(m.snippet) ?? '';
    if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n…`;
    const internal = Number(m.internalDate);
    const receivedAt = Number.isFinite(internal) && internal > 0 ? new Date(internal).toISOString() : ctx.now().toISOString();
    const vendor = findVendorByEmail(ctx.store, from);
    const eventId = vendor ? soleUpcomingEventFor(ctx.store, vendor.id, ctx.now()) : undefined;
    const stored = ctx.store.put('inbox', {
      channel: 'email',
      direction: 'in',
      from,
      to,
      subject,
      body,
      threadKey: str(m.threadId) ?? gid,
      vendorId: vendor?.id,
      eventId,
      read: !labels.includes('UNREAD'),
      receivedAt,
      externalId: gid,
    });
    return stored.id;
  }

  async function profileHistoryId(): Promise<string | undefined> {
    const p = await call(`${GMAIL_BASE}/profile`);
    return isRecord(p) ? (str(p.historyId) ?? (typeof p.historyId === 'number' ? String(p.historyId) : undefined)) : undefined;
  }

  /** New message ids via history.list; undefined when the start id is too old (404) and a resync is needed. */
  async function idsFromHistory(startHistoryId: string): Promise<{ ids: string[]; historyId: string } | undefined> {
    const ids: string[] = [];
    let latest = startHistoryId;
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({ startHistoryId, historyTypes: 'messageAdded', labelId: 'INBOX', maxResults: '100' });
      if (pageToken) params.set('pageToken', pageToken);
      let body: unknown;
      try {
        body = await call(`${GMAIL_BASE}/history?${params}`);
      } catch (err) {
        if (err instanceof IntegrationError && err.status === 404) return undefined;
        throw err;
      }
      if (!isRecord(body)) break;
      if (str(body.historyId)) latest = str(body.historyId)!;
      for (const h of Array.isArray(body.history) ? body.history : []) {
        if (!isRecord(h) || !Array.isArray(h.messagesAdded)) continue;
        for (const added of h.messagesAdded) {
          const msg = isRecord(added) && isRecord(added.message) ? added.message : undefined;
          const id = str(msg?.id);
          if (id && !ids.includes(id)) ids.push(id);
        }
      }
      pageToken = str(body.nextPageToken);
      if (!pageToken) break;
    }
    return { ids, historyId: latest };
  }

  let polling: Promise<ID[]> | undefined;

  async function doPoll(): Promise<ID[]> {
    const cursor: GmailCursor = ctx.store.kv.get<GmailCursor>(GMAIL_CURSOR_KV) ?? {};
    let ids: string[];
    let nextHistory: string | undefined;
    if (!cursor.historyId) {
      // First run: take the current history id and ingest only the last day of INBOX mail.
      nextHistory = await profileHistoryId();
      ids = (await listIds('in:inbox newer_than:1d', 20)).map((m) => m.id);
    } else {
      const h = await idsFromHistory(cursor.historyId);
      if (h) {
        ids = h.ids;
        nextHistory = h.historyId;
      } else {
        // History expired (~1 week retention): resync by date.
        ctx.log.warn('gmail: history cursor expired, resyncing by date');
        nextHistory = await profileHistoryId();
        const afterS = Math.floor((cursor.lastInternalDate ?? ctx.now().getTime() - 86_400_000) / 1000);
        ids = (await listIds(`in:inbox after:${afterS}`, 50)).map((m) => m.id);
      }
    }
    const already = new Set(seen());
    const fresh = ids.filter((id) => !already.has(id));
    const full = await mapLimit(fresh, 4, (id) =>
      getMessage(id, 'full').catch((err: unknown) => {
        // A message can be deleted between history and fetch — skip it.
        if (err instanceof IntegrationError && err.status === 404) return undefined;
        throw err;
      }),
    );
    const messages = full
      .filter((m): m is Record<string, unknown> => m !== undefined)
      .sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const created: ID[] = [];
    let lastInternal = cursor.lastInternalDate ?? 0;
    for (const m of messages) {
      const id = ingest(m);
      if (id) created.push(id);
      const d = Number(m.internalDate);
      if (Number.isFinite(d) && d > lastInternal) lastInternal = d;
    }
    markSeen(fresh);
    ctx.store.kv.set<GmailCursor>(GMAIL_CURSOR_KV, {
      historyId: nextHistory ?? cursor.historyId,
      lastInternalDate: lastInternal || cursor.lastInternalDate || ctx.now().getTime(),
    });
    for (const id of created) onInbound(id);
    return created;
  }

  const api: GmailModule['api'] = {
    enabled: true,
    async send(to, subject, body) {
      if (!body.trim()) throw new Error('Email body is empty');
      const raw = base64url(buildRfc2822({ to, subject, body }));
      const res = await call(`${GMAIL_BASE}/messages/send`, { method: 'POST', body: { raw } });
      const id = isRecord(res) ? str(res.id) : undefined;
      if (!id) throw new IntegrationError('Gmail', 'Gmail returned no message id');
      return { messageId: id };
    },
    async search(query, max = 10) {
      const ids = await listIds(query, Math.min(max, 50));
      const metas = await mapLimit(ids, 5, (m) => getMessage(m.id, 'metadata'));
      return metas.map((m) => {
        const internal = Number(m.internalDate);
        return {
          id: str(m.id) ?? '',
          from: header(m.payload, 'From') ?? '',
          subject: header(m.payload, 'Subject') ?? '',
          snippet: str(m.snippet) ?? '',
          date: header(m.payload, 'Date') ?? (Number.isFinite(internal) && internal > 0 ? new Date(internal).toISOString() : ''),
        };
      });
    },
  };

  return {
    api,
    pollOnce() {
      // Never run two polls at once (timer + manual trigger).
      polling ??= doPoll().finally(() => {
        polling = undefined;
      });
      return polling;
    },
  };
}

// ───────────────────────────── Calendar ─────────────────────────────

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function calTime(v: string, tz: string): Record<string, string> {
  if (DATE_ONLY.test(v)) return { date: v };
  if (!Number.isFinite(Date.parse(v))) throw new Error(`"${v}" is not a valid date/time`);
  return { dateTime: v, timeZone: tz };
}

function addDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function createCalendar(ctx: HubContext, cfg: GoogleConfig, auth: GoogleAuth, http: HttpDeps): CalendarApi & { enabled: true } {
  const calendarId = encodeURIComponent(cfg.calendarId || 'primary');
  const call = (url: string, opts?: Omit<RequestOptions, 'service'>) => googleCall(auth, http, 'Google Calendar', url, opts);
  return {
    enabled: true,
    async list(fromIso, toIso) {
      const out: Awaited<ReturnType<CalendarApi['list']>> = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 5; page++) {
        const params = new URLSearchParams({
          timeMin: new Date(fromIso).toISOString(),
          timeMax: new Date(toIso).toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '250',
        });
        if (pageToken) params.set('pageToken', pageToken);
        const body = await call(`${CALENDAR_BASE}/calendars/${calendarId}/events?${params}`);
        if (!isRecord(body)) break;
        for (const it of Array.isArray(body.items) ? body.items : []) {
          if (!isRecord(it) || it.status === 'cancelled') continue;
          const s = isRecord(it.start) ? it.start : {};
          const e = isRecord(it.end) ? it.end : {};
          const start = str(s.dateTime) ?? str(s.date);
          if (!start) continue;
          out.push({
            id: str(it.id) ?? '',
            title: str(it.summary) ?? '(no title)',
            start,
            end: str(e.dateTime) ?? str(e.date) ?? start,
            location: str(it.location),
          });
        }
        pageToken = str(body.nextPageToken);
        if (!pageToken) break;
      }
      return out;
    },
    async create(ev) {
      if (!ev.title.trim()) throw new Error('Calendar event needs a title');
      const start = calTime(ev.start, ctx.config.timezone);
      let end = calTime(ev.end, ctx.config.timezone);
      if (start.date && end.date && end.date <= start.date) end = { date: addDay(start.date) }; // all-day end is exclusive
      if (start.dateTime && end.dateTime && Date.parse(end.dateTime) <= Date.parse(start.dateTime)) {
        throw new Error('Calendar event end must be after its start');
      }
      const body = await call(`${CALENDAR_BASE}/calendars/${calendarId}/events`, {
        method: 'POST',
        body: {
          summary: ev.title.trim(),
          location: ev.location,
          description: ev.description,
          start,
          end,
        },
      });
      const id = isRecord(body) ? str(body.id) : undefined;
      if (!id) throw new IntegrationError('Google Calendar', 'Google Calendar returned no event id');
      return { id };
    },
  };
}
