/**
 * The station API as the kiosk sees it (badges/SPEC.md "Station REST"). Two implementations:
 * HttpStation (real station on :7300, via fetch + SSE) and MockStation (src/mock, `?mock=1`).
 */
import type {
  Attendee,
  DiscoveredPrinter,
  DriverOption,
  ImportResult,
  MediaProfile,
  PrintJob,
  Printer,
  PrinterBackend,
  SavedTemplate,
  StationEvent,
  StationSettings,
  StationState,
} from './types.ts';
import {
  listOf,
  normalizeAttendee,
  normalizeAttendees,
  normalizeDiscovery,
  normalizeDriverOptions,
  normalizeImport,
  normalizeJob,
  normalizePrinter,
  normalizeProfile,
  normalizeSettings,
  normalizeState,
  normalizeStats,
} from './normalize.ts';
import { ReconnectingEventSource, type EventSourceLike } from './sse.ts';

export type ColumnMapping = Partial<Record<'code' | 'first' | 'last' | 'fullName' | 'company' | 'title' | 'category' | 'email' | 'phone', number>>;

export interface NewAttendee {
  first: string;
  last: string;
  company?: string;
  title?: string;
  email?: string;
  phone?: string;
  category?: string;
}

export interface CheckinResult {
  attendee: Attendee;
  alreadyCheckedIn: boolean;
}

export interface PrintRequest {
  attendeeId: string;
  template?: string;
  copies?: number;
  profileId?: string;
  /** Idempotency key: a retried/replayed request never prints twice (station dedupes by it). */
  requestId?: string;
}

export interface DiscoveryResult {
  found: DiscoveredPrinter[];
  /** The station's one-line advice ("Use backend usb-direct with /dev/usb/lp0 …"). */
  recommendation?: string;
}

export interface Station {
  readonly kind: 'http' | 'mock';
  /** Pair this tablet as a kiosk (PIN) → long-lived kiosk token. */
  pair(pin: string, deviceName: string): Promise<{ token: string }>;
  /** Verify the staff PIN; on success staff-only calls are authorised until endStaff(). */
  verifyPin(pin: string): Promise<boolean>;
  /** Drop staff rights (staff mode locked / one-off reprint done). */
  endStaff(): void;
  /** Change the staff/pairing PIN (staff only). */
  changePin(pin: string): Promise<void>;
  state(): Promise<StationState>;
  attendees(opts?: { q?: string; category?: string; limit?: number }): Promise<Attendee[]>;
  attendeeByCode(code: string): Promise<Attendee | null>;
  register(a: NewAttendee & { clientId?: string }): Promise<Attendee>;
  patchAttendee(id: string, patch: Partial<Attendee>): Promise<Attendee>;
  checkin(ref: { code?: string; id?: string }): Promise<CheckinResult>;
  print(req: PrintRequest): Promise<PrintJob>;
  /**
   * Staff batch: the attendees are laid out on as few sheets as the template allows (A4 4-up → 4
   * per sheet) — never one sheet per badge. Returns the station's job(s).
   */
  printBatch(req: { attendeeIds: string[]; template?: string; profileId?: string }): Promise<PrintJob[]>;
  jobs(): Promise<PrintJob[]>;
  retryJob(id: string): Promise<PrintJob>;
  importCsv(csv: string, mapping: ColumnMapping, opts?: { dryRun?: boolean }): Promise<ImportResult>;
  printers(): Promise<Printer[]>;
  discover(): Promise<DiscoveryResult>;
  addPrinter(p: { backend: PrinterBackend; queue?: string; uri?: string; name?: string; isDefault?: boolean }): Promise<Printer>;
  cupsSetup(p: { deviceUri: string; model?: string; ppd?: string }): Promise<{ ok: boolean; command: string; output?: string; queue?: string }>;
  updatePrinter(id: string, patch: Partial<Printer>): Promise<Printer>;
  printerOptions(id: string): Promise<DriverOption[]>;
  testPrint(id: string, profileId?: string): Promise<PrintJob>;
  calibrationPage(id: string, profileId: string): Promise<PrintJob>;
  profiles(): Promise<MediaProfile[]>;
  saveProfile(p: MediaProfile): Promise<MediaProfile>;
  deleteProfile(id: string): Promise<void>;
  importProfiles(json: unknown): Promise<MediaProfile[]>;
  exportProfile(id: string): Promise<unknown>;
  settings(): Promise<StationSettings>;
  /** Saves the keys the station knows (see STATION_SETTING_KEYS); kiosk-only prefs are kept by the App. */
  saveSettings(s: Partial<StationSettings>): Promise<StationSettings>;
  template(id: string): Promise<SavedTemplate | null>;
  saveTemplate(t: SavedTemplate): Promise<SavedTemplate>;
  /** Subscribe to realtime events. Returns an unsubscribe function. */
  subscribe(onEvent: (e: StationEvent) => void, onStatus: (connected: boolean) => void): () => void;
}

/** Settings stored on the station (`PUT /api/settings` rejects any other key). */
export const STATION_SETTING_KEYS = [
  'stationName', 'eventName', 'eventDate', 'venue', 'backText', 'defaultTemplate', 'defaultProfileId', 'renderDpi',
  'autoPrintOnCheckin', 'kioskWalkup', 'walkupPrefix', 'logoPng', 'webhookUrl', 'webhookSecret', 'sourceUrl', 'sourceToken',
  'pullIntervalS', 'printRequestsPull', 'corsOrigins',
] as const;

/** Kiosk field → station field renames. */
const TO_STATION: Record<string, string> = { walkupEnabled: 'kioskWalkup' };

/** Keep only what the station accepts, with renames applied. */
export function stationSettingsPatch(s: Partial<StationSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    const key = TO_STATION[k] ?? k;
    if ((STATION_SETTING_KEYS as readonly string[]).includes(key) && v !== undefined) out[key] = v;
  }
  return out;
}

export class StationError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: 'http' | 'network' | 'timeout' | 'auth',
    readonly body?: unknown,
  ) {
    super(message);
  }
  /** True when the station could not be reached at all (go offline / queue). */
  get offline(): boolean {
    return this.code === 'network' || this.code === 'timeout' || this.status === 502 || this.status === 503 || this.status === 504;
  }
  /** Machine-readable reason from the station body (`{code:'already-printed'}`), if any. */
  get reason(): string | undefined {
    const b = this.body as { code?: unknown; details?: { code?: unknown } } | undefined;
    const c = b?.code ?? b?.details?.code;
    return typeof c === 'string' ? c : undefined;
  }
}

export interface HttpStationOptions {
  base?: string;
  /** The paired kiosk token. */
  token?: () => string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  eventSource?: (url: string) => EventSourceLike;
  /** Page size for the attendee download (station max 500). */
  pageSize?: number;
}

/** Real station client (badges/station routes). Every method throws StationError. */
export class HttpStation implements Station {
  readonly kind = 'http' as const;
  private base: string;
  private f: typeof fetch;
  private timeoutMs: number;
  /** Staff session token from a verified PIN (in memory only — never persisted on a public kiosk). */
  private staffToken: string | null = null;
  constructor(private o: HttpStationOptions = {}) {
    this.base = (o.base ?? '').replace(/\/$/, '');
    this.f = o.fetch ?? ((...a) => fetch(...a));
    this.timeoutMs = o.timeoutMs ?? 8000;
  }

  private bearer(): string | null {
    return this.staffToken ?? this.o.token?.() ?? null;
  }

  private async req<T = unknown>(method: string, path: string, body?: unknown, opts: { timeoutMs?: number; noAuth?: boolean } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    const tok = opts.noAuth ? null : this.bearer();
    if (tok) headers.authorization = `Bearer ${tok}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const ms = opts.timeoutMs ?? this.timeoutMs;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl?.abort();
    }, ms);
    let res: Response;
    try {
      res = await this.f(this.base + path, { method, headers, body: payload, signal: ctl?.signal });
    } catch (e) {
      throw new StationError(timedOut ? `Station did not answer in ${ms} ms` : `Station unreachable (${(e as Error).message})`, 0, timedOut ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text().catch(() => '');
    let data: unknown = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const msg =
        (typeof data === 'object' && data && ('error' in data || 'message' in data)
          ? String((data as { error?: unknown; message?: unknown }).error ?? (data as { message?: unknown }).message)
          : '') || `HTTP ${res.status}`;
      // An expired staff session must not lock the kiosk out: drop it and retry once with the kiosk token.
      if (res.status === 401 && this.staffToken && tok === this.staffToken) {
        this.staffToken = null;
        return this.req<T>(method, path, body, opts);
      }
      throw new StationError(msg, res.status, res.status === 401 ? 'auth' : 'http', data);
    }
    return data as T;
  }

  async pair(pin: string, deviceName: string) {
    const r = await this.req<{ token?: string }>('POST', '/api/auth/pin', { pin, kiosk: true, name: deviceName }, { noAuth: true });
    if (!r?.token) throw new StationError('Pairing failed: no token', 500, 'http');
    return { token: r.token };
  }
  async verifyPin(pin: string) {
    try {
      const r = await this.req<{ token?: string; role?: string }>('POST', '/api/auth/pin', { pin, name: 'kiosk staff' }, { noAuth: true });
      if (!r?.token) return false;
      this.staffToken = r.token;
      return true;
    } catch (e) {
      if (e instanceof StationError && (e.status === 400 || e.status === 401 || e.status === 403 || e.status === 429)) return false;
      throw e;
    }
  }
  endStaff() {
    const t = this.staffToken;
    this.staffToken = null;
    if (!t) return;
    // best effort: revoke the staff session on the station
    void this.f(this.base + '/api/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);
  }
  async changePin(pin: string) {
    await this.req('PUT', '/api/auth/pin', { pin });
  }
  async state() {
    const [raw, failed] = await Promise.all([
      this.req('GET', '/api/state'),
      this.req('GET', '/api/jobs?state=failed&limit=5').catch(() => []),
    ]);
    const st = normalizeState(raw);
    const errs = listOf(failed, 'jobs')
      .map(normalizeJob)
      .filter((j): j is PrintJob => !!j && !!j.error)
      .map((j) => ({ at: j.updatedAt ?? j.createdAt ?? '', message: j.attendeeName ? `${j.attendeeName}: ${j.error}` : String(j.error), jobId: j.id }));
    if (errs.length && !st.stats.recentErrors.length) st.stats.recentErrors = errs;
    return st;
  }
  async attendees(o: { q?: string; category?: string; limit?: number } = {}) {
    const want = o.limit ?? 100000;
    const page = Math.min(500, this.o.pageSize ?? 500);
    const out: Attendee[] = [];
    for (let offset = 0; out.length < want; ) {
      const p = new URLSearchParams();
      if (o.q) p.set('q', o.q);
      if (o.category) p.set('category', o.category);
      p.set('limit', String(Math.min(page, want - out.length)));
      p.set('offset', String(offset));
      const raw = await this.req<{ total?: number }>('GET', `/api/attendees?${p}`, undefined, { timeoutMs: 30000 });
      const items = normalizeAttendees(raw);
      out.push(...items);
      offset += items.length;
      const total = typeof raw?.total === 'number' ? raw.total : undefined;
      if (items.length === 0 || (total !== undefined ? offset >= total : items.length < page)) break;
    }
    return out;
  }
  async attendeeByCode(code: string) {
    try {
      return normalizeAttendee(await this.req('GET', `/api/attendees/by-code/${encodeURIComponent(code)}`));
    } catch (e) {
      if (e instanceof StationError && e.status === 404) return null;
      throw e;
    }
  }
  async register(a: NewAttendee & { clientId?: string }) {
    const { clientId: _c, ...fields } = a;
    const r = await this.req('POST', '/api/attendees', { ...fields, checkIn: true });
    const x = normalizeAttendee((r as { attendee?: unknown })?.attendee ?? r);
    if (!x) throw new StationError('Bad register response', 500, 'http', r);
    return x;
  }
  async patchAttendee(id: string, patch: Partial<Attendee>) {
    const r = await this.req('PATCH', `/api/attendees/${encodeURIComponent(id)}`, patch);
    const x = normalizeAttendee((r as { attendee?: unknown })?.attendee ?? r);
    if (!x) throw new StationError('Bad patch response', 500, 'http', r);
    return x;
  }
  async checkin(ref: { code?: string; id?: string }) {
    const r = await this.req<Record<string, unknown>>('POST', '/api/checkin', { ...ref, print: false });
    const a = normalizeAttendee(r?.attendee ?? r);
    if (!a) throw new StationError('Bad check-in response', 500, 'http', r);
    return { attendee: a, alreadyCheckedIn: Boolean(r?.alreadyCheckedIn ?? r?.already_checked_in ?? r?.already) };
  }
  async print(req: PrintRequest) {
    const body: Record<string, unknown> = { attendeeId: req.attendeeId };
    if (req.template) body.template = req.template;
    if (req.copies) body.copies = req.copies;
    if (req.profileId) body.profileId = req.profileId;
    if (req.requestId) body.requestId = req.requestId;
    const r = await this.req('POST', '/api/print', body);
    const j = normalizeJob(r);
    if (!j) throw new StationError('Bad print response', 500, 'http', r);
    return j;
  }
  async printBatch(req: { attendeeIds: string[]; template?: string; profileId?: string }) {
    const r = await this.req('POST', '/api/print/batch', { ...req, onlyNotPrinted: false }, { timeoutMs: 20000 });
    return listOf(r, 'jobs').map(normalizeJob).filter((j): j is PrintJob => !!j);
  }
  async jobs() {
    return listOf(await this.req('GET', '/api/jobs?limit=100'), 'jobs').map(normalizeJob).filter((j): j is PrintJob => !!j);
  }
  async retryJob(id: string) {
    const j = normalizeJob(await this.req('POST', `/api/jobs/${encodeURIComponent(id)}/retry`, {}));
    if (!j) throw new StationError('Bad retry response', 500, 'http');
    return j;
  }
  async importCsv(csv: string, mapping: ColumnMapping, o: { dryRun?: boolean } = {}) {
    const r = await this.req<Record<string, unknown>>('POST', '/api/attendees/import', { csv, mapping, dryRun: !!o.dryRun }, { timeoutMs: 60000 });
    return normalizeImport(r);
  }
  async printers() {
    return listOf(await this.req('GET', '/api/printers'), 'printers').map(normalizePrinter).filter((p): p is Printer => !!p);
  }
  async discover() {
    return normalizeDiscovery(await this.req('POST', '/api/printers/discover', {}, { timeoutMs: 20000 }));
  }
  async addPrinter(p: { backend: PrinterBackend; queue?: string; uri?: string; name?: string; isDefault?: boolean }) {
    const { isDefault, ...rest } = p;
    const r = normalizePrinter(await this.req('POST', '/api/printers', { ...rest, makeDefault: !!isDefault }, { timeoutMs: 15000 }));
    if (!r) throw new StationError('Bad printer response', 500, 'http');
    return r;
  }
  async cupsSetup(p: { deviceUri: string; model?: string; ppd?: string }) {
    const r = await this.req<Record<string, unknown>>('POST', '/api/printers/cups-setup', p, { timeoutMs: 30000 });
    const printer = r?.printer as { queue?: unknown } | undefined;
    return {
      ok: Boolean(r?.ok),
      command: String(r?.command ?? (Array.isArray(r?.commands) ? (r.commands as unknown[]).join('\n') : '')),
      output: r?.output ? String(r.output) : r?.error ? String(r.error) : undefined,
      queue: printer?.queue ? String(printer.queue) : r?.queue ? String(r.queue) : undefined,
    };
  }
  async updatePrinter(id: string, patch: Partial<Printer>) {
    const r = normalizePrinter(await this.req('PATCH', `/api/printers/${encodeURIComponent(id)}`, patch));
    if (!r) throw new StationError('Bad printer response', 500, 'http');
    return r;
  }
  async printerOptions(id: string) {
    return normalizeDriverOptions(await this.req('GET', `/api/printers/${encodeURIComponent(id)}/options`, undefined, { timeoutMs: 15000 }));
  }
  async testPrint(id: string, profileId?: string) {
    const j = normalizeJob(await this.req('POST', `/api/printers/${encodeURIComponent(id)}/test`, profileId ? { profileId } : {}));
    if (!j) throw new StationError('Bad test response', 500, 'http');
    return j;
  }
  async calibrationPage(id: string, profileId: string) {
    const j = normalizeJob(await this.req('POST', `/api/printers/${encodeURIComponent(id)}/calibration-page`, { profileId }));
    if (!j) throw new StationError('Bad calibration response', 500, 'http');
    return j;
  }
  async profiles() {
    return listOf(await this.req('GET', '/api/media-profiles'), 'profiles').map(normalizeProfile).filter((p): p is MediaProfile => !!p);
  }
  async saveProfile(p: MediaProfile) {
    const isNew = !p.id || p.id.startsWith('new-');
    const { id: _id, updatedAt: _u, ...body } = p;
    const r = normalizeProfile(await this.req(isNew ? 'POST' : 'PUT', isNew ? '/api/media-profiles' : `/api/media-profiles/${encodeURIComponent(p.id)}`, body));
    if (!r) throw new StationError('Bad profile response', 500, 'http');
    return r;
  }
  async deleteProfile(id: string) {
    await this.req('DELETE', `/api/media-profiles/${encodeURIComponent(id)}`);
  }
  async importProfiles(json: unknown) {
    return listOf(await this.req('POST', '/api/media-profiles/import', json), 'profiles', 'imported').map(normalizeProfile).filter((p): p is MediaProfile => !!p);
  }
  async exportProfile(id: string) {
    return this.req('GET', `/api/media-profiles/${encodeURIComponent(id)}/export`);
  }
  async settings() {
    const r = await this.req<Record<string, unknown>>('GET', '/api/settings');
    return normalizeSettings(r?.settings ?? r);
  }
  async saveSettings(s: Partial<StationSettings>) {
    const patch = stationSettingsPatch(s);
    const r = await this.req<Record<string, unknown>>('PUT', '/api/settings', patch);
    return normalizeSettings(r?.settings ?? r);
  }
  async template(id: string) {
    try {
      const r = await this.req<Record<string, unknown>>('GET', `/api/templates/${encodeURIComponent(id)}`);
      if (!r || typeof r !== 'object') return null;
      // The kiosk stores its designer options next to the core template (`orbitDesign`).
      const design = (r.orbitDesign ?? r.design) as SavedTemplate['design'] | undefined;
      if (!design) return null;
      const { orbitDesign: _d, ...template } = r;
      return { id, design, template };
    } catch (e) {
      if (e instanceof StationError && e.status === 404) return null;
      throw e;
    }
  }
  async saveTemplate(t: SavedTemplate) {
    const body = { ...(t.template as Record<string, unknown>), id: t.id, orbitDesign: { ...t.design, logo: null } };
    await this.req('PUT', `/api/templates/${encodeURIComponent(t.id)}`, body, { timeoutMs: 20000 });
    // The station renders the logo from its own setting (base64 PNG).
    const logo = t.design.logo;
    await this.req('PUT', '/api/settings', { logoPng: logo ? logo.replace(/^data:image\/png;base64,/, '') : null, backText: t.design.backText ?? '' }, { timeoutMs: 20000 });
    return t;
  }
  subscribe(onEvent: (e: StationEvent) => void, onStatus: (connected: boolean) => void) {
    // EventSource cannot send headers: the station accepts ?token= on this route only.
    const tok = this.o.token?.();
    const url = `${this.base}/api/events${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
    const es = new ReconnectingEventSource(url, {
      create: this.o.eventSource,
      onStatus,
      onMessage: (type, data) => {
        for (const e of decodeStationEvents(type, data)) onEvent(e);
      },
    });
    return () => es.close();
  }
}

/**
 * Map an SSE (event name, JSON data) pair to typed StationEvents. Accepts `{type, …}` on the default
 * channel too. `hello` (sent on connect) carries a snapshot: stats + printers + active jobs.
 */
export function decodeStationEvents(type: string, data: unknown): StationEvent[] {
  let t = type;
  const d = data;
  if ((t === 'message' || !t) && d && typeof d === 'object' && 'type' in d) t = String((d as { type: unknown }).type);
  const obj = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
  const inner = (k: string) => (k in obj ? obj[k] : d);
  switch (t) {
    case 'hello': {
      const out: StationEvent[] = [];
      if (obj.stats) out.push({ type: 'stats', stats: normalizeStats(obj.stats) });
      const printers = listOf(obj.printers).map(normalizePrinter).filter((p): p is Printer => !!p);
      if (printers.length) out.push({ type: 'printer', printer: printers.find((p) => p.isDefault) ?? printers[0]! });
      for (const j of listOf(obj.jobs)) {
        const job = normalizeJob(j);
        if (job) out.push({ type: 'job', job });
      }
      return out;
    }
    case 'job':
    case 'job.update':
    case 'job-state': {
      const job = normalizeJob(inner('job'));
      return job ? [{ type: 'job', job }] : [];
    }
    case 'printer':
    case 'printer.status': {
      const printer = normalizePrinter(inner('printer'));
      return printer ? [{ type: 'printer', printer }] : [];
    }
    case 'stats':
      return [{ type: 'stats', stats: normalizeStats(inner('stats')) }];
    case 'attendee':
    case 'attendee.updated':
    case 'checkin':
    case 'registered': {
      const attendee = normalizeAttendee(inner('attendee'));
      return attendee ? [{ type: 'attendee', attendee }] : [];
    }
    case 'settings':
      // The station sends `{changed: [keys]}`; a full settings object is accepted too.
      if (Array.isArray(obj.changed) || !('eventName' in obj || 'settings' in obj)) return [{ type: 'refresh', what: 'state' }];
      return [{ type: 'settings', settings: normalizeSettings(inner('settings')) }];
    case 'import':
      return [{ type: 'refresh', what: 'attendees' }];
    case 'notice': {
      const msg = typeof obj.message === 'string' ? obj.message : typeof d === 'string' ? d : '';
      return msg ? [{ type: 'notice', message: msg, level: obj.level === 'error' || obj.level === 'warn' ? obj.level : 'info' }] : [];
    }
    default:
      return [];
  }
}

/** Single-event form (first event), kept for callers/tests that expect one. */
export function decodeStationEvent(type: string, data: unknown): StationEvent | null {
  return decodeStationEvents(type, data)[0] ?? null;
}
