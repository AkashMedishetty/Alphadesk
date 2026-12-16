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
  SavedTemplate,
  StationEvent,
  StationSettings,
  StationState,
} from './types.ts';
import {
  listOf,
  normalizeAttendee,
  normalizeAttendees,
  normalizeDiscovered,
  normalizeDriverOptions,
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

export interface Station {
  readonly kind: 'http' | 'mock';
  pair(pin: string, deviceName: string): Promise<{ token: string }>;
  verifyPin(pin: string): Promise<boolean>;
  state(): Promise<StationState>;
  attendees(opts?: { q?: string; category?: string; limit?: number }): Promise<Attendee[]>;
  attendeeByCode(code: string): Promise<Attendee | null>;
  register(a: NewAttendee & { clientId?: string }): Promise<Attendee>;
  patchAttendee(id: string, patch: Partial<Attendee>): Promise<Attendee>;
  checkin(ref: { code?: string; id?: string }): Promise<CheckinResult>;
  print(req: { attendeeId: string; template?: string; copies?: number; profileId?: string }): Promise<PrintJob>;
  jobs(): Promise<PrintJob[]>;
  retryJob(id: string): Promise<PrintJob>;
  importCsv(csv: string, mapping: ColumnMapping, opts?: { dryRun?: boolean }): Promise<ImportResult>;
  printers(): Promise<Printer[]>;
  discover(): Promise<DiscoveredPrinter[]>;
  addPrinter(p: { backend: 'cups' | 'ipp' | 'virtual'; queue?: string; uri?: string; name?: string; isDefault?: boolean }): Promise<Printer>;
  cupsSetup(p: { deviceUri: string; model?: string; ppd?: string }): Promise<{ ok: boolean; command: string; output?: string; queue?: string }>;
  updatePrinter(id: string, patch: Partial<Printer>): Promise<Printer>;
  printerOptions(id: string): Promise<DriverOption[]>;
  testPrint(id: string): Promise<PrintJob>;
  calibrationPage(id: string, profileId: string): Promise<PrintJob>;
  profiles(): Promise<MediaProfile[]>;
  saveProfile(p: MediaProfile): Promise<MediaProfile>;
  deleteProfile(id: string): Promise<void>;
  importProfiles(json: unknown): Promise<MediaProfile[]>;
  exportProfile(id: string): Promise<unknown>;
  settings(): Promise<StationSettings>;
  saveSettings(s: Partial<StationSettings> & { pin?: string }): Promise<StationSettings>;
  template(id: string): Promise<SavedTemplate | null>;
  saveTemplate(t: SavedTemplate): Promise<SavedTemplate>;
  /** Subscribe to realtime events. Returns an unsubscribe function. */
  subscribe(onEvent: (e: StationEvent) => void, onStatus: (connected: boolean) => void): () => void;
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
}

export interface HttpStationOptions {
  base?: string;
  token?: () => string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  eventSource?: (url: string) => EventSourceLike;
}

/** Real station client. Every method throws StationError. */
export class HttpStation implements Station {
  readonly kind = 'http' as const;
  private base: string;
  private f: typeof fetch;
  private timeoutMs: number;
  constructor(private o: HttpStationOptions = {}) {
    this.base = (o.base ?? '').replace(/\/$/, '');
    this.f = o.fetch ?? ((...a) => fetch(...a));
    this.timeoutMs = o.timeoutMs ?? 8000;
  }

  private async req<T = unknown>(method: string, path: string, body?: unknown, opts: { timeoutMs?: number; raw?: boolean } = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    const tok = this.o.token?.();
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
      throw new StationError(msg, res.status, res.status === 401 || res.status === 403 ? 'auth' : 'http', data);
    }
    return data as T;
  }

  async pair(pin: string, deviceName: string) {
    const r = await this.req<{ token?: string }>('POST', '/api/pair', { pin, deviceName });
    if (!r?.token) throw new StationError('Pairing failed: no token', 500, 'http');
    return { token: r.token };
  }
  async verifyPin(pin: string) {
    try {
      const r = await this.req<{ ok?: boolean }>('POST', '/api/pair', { pin, deviceName: 'staff-unlock', verifyOnly: true });
      return r?.ok !== false;
    } catch (e) {
      if (e instanceof StationError && (e.status === 401 || e.status === 403)) return false;
      throw e;
    }
  }
  async state() {
    const raw = await this.req('GET', '/api/state');
    return normalizeState(raw);
  }
  async attendees(o: { q?: string; category?: string; limit?: number } = {}) {
    const p = new URLSearchParams();
    if (o.q) p.set('q', o.q);
    if (o.category) p.set('category', o.category);
    p.set('limit', String(o.limit ?? 50000));
    return normalizeAttendees(await this.req('GET', `/api/attendees?${p}`, undefined, { timeoutMs: 30000 }));
  }
  async attendeeByCode(code: string) {
    const list = normalizeAttendees(await this.req('GET', `/api/attendees?q=${encodeURIComponent(code)}&limit=20`));
    return list.find((a) => a.code.toLowerCase() === code.toLowerCase()) ?? null;
  }
  async register(a: NewAttendee & { clientId?: string }) {
    const r = await this.req('POST', '/api/attendees', { ...a, source: 'walkup' });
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
    const r = await this.req<Record<string, unknown>>('POST', '/api/checkin', ref);
    const a = normalizeAttendee(r?.attendee ?? r);
    if (!a) throw new StationError('Bad check-in response', 500, 'http', r);
    return { attendee: a, alreadyCheckedIn: Boolean(r?.alreadyCheckedIn ?? r?.already_checked_in ?? r?.already) };
  }
  async print(req: { attendeeId: string; template?: string; copies?: number; profileId?: string }) {
    const r = await this.req('POST', '/api/print', req);
    const j = normalizeJob(r);
    if (!j) throw new StationError('Bad print response', 500, 'http', r);
    return j;
  }
  async jobs() {
    return listOf(await this.req('GET', '/api/jobs'), 'jobs').map(normalizeJob).filter((j): j is PrintJob => !!j);
  }
  async retryJob(id: string) {
    const j = normalizeJob(await this.req('POST', `/api/jobs/${encodeURIComponent(id)}/retry`));
    if (!j) throw new StationError('Bad retry response', 500, 'http');
    return j;
  }
  async importCsv(csv: string, mapping: ColumnMapping, o: { dryRun?: boolean } = {}) {
    const r = await this.req<Record<string, unknown>>('POST', '/api/attendees/import', { csv, mapping, dryRun: !!o.dryRun }, { timeoutMs: 60000 });
    return {
      created: Number(r?.created ?? r?.inserted ?? 0),
      updated: Number(r?.updated ?? 0),
      skipped: Number(r?.skipped ?? 0),
      errors: Array.isArray(r?.errors) ? r.errors.map(String) : undefined,
    };
  }
  async printers() {
    return listOf(await this.req('GET', '/api/printers'), 'printers').map(normalizePrinter).filter((p): p is Printer => !!p);
  }
  async discover() {
    return listOf(await this.req('POST', '/api/printers/discover', {}, { timeoutMs: 20000 }), 'printers', 'found')
      .map(normalizeDiscovered)
      .filter((p): p is DiscoveredPrinter => !!p);
  }
  async addPrinter(p: { backend: 'cups' | 'ipp' | 'virtual'; queue?: string; uri?: string; name?: string; isDefault?: boolean }) {
    const r = normalizePrinter(await this.req('POST', '/api/printers', p, { timeoutMs: 15000 }));
    if (!r) throw new StationError('Bad printer response', 500, 'http');
    return r;
  }
  async cupsSetup(p: { deviceUri: string; model?: string; ppd?: string }) {
    const r = await this.req<Record<string, unknown>>('POST', '/api/printers/cups-setup', p, { timeoutMs: 30000 });
    return { ok: Boolean(r?.ok), command: String(r?.command ?? ''), output: r?.output ? String(r.output) : undefined, queue: r?.queue ? String(r.queue) : undefined };
  }
  async updatePrinter(id: string, patch: Partial<Printer>) {
    const r = normalizePrinter(await this.req('POST', '/api/printers', { id, ...patch }));
    if (!r) throw new StationError('Bad printer response', 500, 'http');
    return r;
  }
  async printerOptions(id: string) {
    return normalizeDriverOptions(await this.req('GET', `/api/printers/${encodeURIComponent(id)}/options`, undefined, { timeoutMs: 15000 }));
  }
  async testPrint(id: string) {
    const j = normalizeJob(await this.req('POST', `/api/printers/${encodeURIComponent(id)}/test`, {}));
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
    const body = { ...p, id: isNew ? undefined : p.id };
    const r = normalizeProfile(await this.req(isNew ? 'POST' : 'PUT', isNew ? '/api/media-profiles' : `/api/media-profiles/${encodeURIComponent(p.id)}`, body));
    if (!r) throw new StationError('Bad profile response', 500, 'http');
    return r;
  }
  async deleteProfile(id: string) {
    await this.req('DELETE', `/api/media-profiles/${encodeURIComponent(id)}`);
  }
  async importProfiles(json: unknown) {
    return listOf(await this.req('POST', '/api/media-profiles/import', json), 'profiles').map(normalizeProfile).filter((p): p is MediaProfile => !!p);
  }
  async exportProfile(id: string) {
    return this.req('GET', `/api/media-profiles/${encodeURIComponent(id)}/export`);
  }
  async settings() {
    const r = await this.req<Record<string, unknown>>('GET', '/api/settings');
    return normalizeSettings(r?.settings ?? r);
  }
  async saveSettings(s: Partial<StationSettings> & { pin?: string }) {
    const r = await this.req<Record<string, unknown>>('PUT', '/api/settings', s);
    return normalizeSettings(r?.settings ?? r);
  }
  async template(id: string) {
    try {
      const r = await this.req<Record<string, unknown>>('GET', `/api/templates/${encodeURIComponent(id)}`);
      if (!r) return null;
      if (r.design) return r as unknown as SavedTemplate;
      return { id, design: null as never, template: r.template ?? r };
    } catch (e) {
      if (e instanceof StationError && e.status === 404) return null;
      throw e;
    }
  }
  async saveTemplate(t: SavedTemplate) {
    await this.req('PUT', `/api/templates/${encodeURIComponent(t.id)}`, t);
    return t;
  }
  subscribe(onEvent: (e: StationEvent) => void, onStatus: (connected: boolean) => void) {
    const tok = this.o.token?.();
    const url = `${this.base}/api/events${tok ? `?token=${encodeURIComponent(tok)}` : ''}`;
    const es = new ReconnectingEventSource(url, {
      create: this.o.eventSource,
      onStatus,
      onMessage: (type, data) => {
        const e = decodeStationEvent(type, data);
        if (e) onEvent(e);
      },
    });
    return () => es.close();
  }
}

/** Map an SSE (event name, JSON data) pair to a typed StationEvent. Accepts `{type, …}` on the default channel too. */
export function decodeStationEvent(type: string, data: unknown): StationEvent | null {
  let t = type;
  let d = data;
  if ((t === 'message' || !t) && d && typeof d === 'object' && 'type' in d) t = String((d as { type: unknown }).type);
  const inner = (k: string) => (d && typeof d === 'object' && k in d ? (d as Record<string, unknown>)[k] : d);
  switch (t) {
    case 'job':
    case 'job.update':
    case 'job-state': {
      const job = normalizeJob(inner('job'));
      return job ? { type: 'job', job } : null;
    }
    case 'printer':
    case 'printer.status': {
      const printer = normalizePrinter(inner('printer'));
      return printer ? { type: 'printer', printer } : null;
    }
    case 'stats':
      return { type: 'stats', stats: normalizeStats(inner('stats')) };
    case 'attendee':
    case 'attendee.updated':
    case 'checkin':
    case 'registered': {
      const attendee = normalizeAttendee(inner('attendee'));
      return attendee ? { type: 'attendee', attendee } : null;
    }
    case 'settings':
      return { type: 'settings', settings: normalizeSettings(inner('settings')) };
    default:
      d = undefined;
      return null;
  }
}
