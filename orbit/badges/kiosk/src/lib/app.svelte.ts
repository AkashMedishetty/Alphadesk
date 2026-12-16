/**
 * Kiosk application state (Svelte 5 runes) + actions. One instance, `app`, shared by all screens.
 *
 * Data flow: station (HTTP or mock) → IndexedDB cache → in-memory search index. Writes go to the
 * station directly when reachable, otherwise into the outbox (replayed on reconnect). Realtime
 * job/printer/stats updates arrive over SSE.
 */
import { AttendeeIndex, type SearchHit } from './search.ts';
import { HttpStation, StationError, type NewAttendee, type Station } from './station.ts';
import { openKV, type KV, MemoryKV } from './kv.ts';
import { Outbox, newTempId } from './outbox.ts';
import { DEFAULT_SETTINGS, emptyStats, isJobFinal } from './normalize.ts';
import { checkPinCache, makePinCache, PinThrottle, type PinCache } from './pin.ts';
import type { Attendee, PrintJob, Printer, StationEvent, StationSettings, Stats, DesignOptions, SavedTemplate, MediaProfile, PrintPath } from './types.ts';
import { usbPrinter } from './usb-direct.svelte.ts';
import { normalizeDesign } from './design.ts';

export type Route =
  | { name: 'attract' }
  | { name: 'search' }
  | { name: 'scan' }
  | { name: 'confirm'; id: string }
  | { name: 'printing' }
  | { name: 'success' }
  | { name: 'walkup' }
  | { name: 'pair' }
  | { name: 'staff'; tab: StaffTab; arg?: string };

export type StaffTab = 'dashboard' | 'attendees' | 'batch' | 'import' | 'designer' | 'printer' | 'settings';

export type Conn = 'online' | 'offline' | 'connecting';

export interface Toast {
  id: number;
  kind: 'info' | 'ok' | 'warn' | 'error';
  text: string;
}

export interface PrintFlow {
  attendee: Attendee;
  job: PrintJob | null;
  /** 'station' job in progress, 'usb' this tablet prints over USB, 'dialog' system print, 'queued' saved for later (offline). */
  via: 'station' | 'usb' | 'dialog' | 'queued';
  error: string | null;
  startedAt: number;
  reprint: boolean;
  /** Idempotency key sent with the print (also used when the request is replayed from the outbox). */
  requestId: string;
}

/**
 * Settings that belong to this tablet (the station rejects unknown keys): kept in IndexedDB and
 * layered over the station's settings.
 */
export const KIOSK_PREF_KEYS = ['idleTimeoutS', 'staffLockS', 'reprintPolicy', 'walkupCategories', 'categories', 'editableFields', 'printPath', 'dialogFallback'] as const;

function newRequestId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return `kiosk-${c.randomUUID()}`;
  return `kiosk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const LS = {
  token: 'orbit.kiosk.token',
  theme: 'orbit.kiosk.theme',
  printPath: 'orbit.kiosk.printPath',
  mock: 'orbit.kiosk.mock',
  pinLength: 'orbit.kiosk.pinLength',
};

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const [path = '', query = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  const q = new URLSearchParams(query);
  switch (parts[0]) {
    case 'search':
      return { name: 'search' };
    case 'scan':
      return { name: 'scan' };
    case 'walkup':
      return { name: 'walkup' };
    case 'confirm':
      return parts[1] ? { name: 'confirm', id: decodeURIComponent(parts[1]) } : { name: 'attract' };
    case 'printing':
      return { name: 'printing' };
    case 'success':
      return { name: 'success' };
    case 'pair':
      return { name: 'pair' };
    case 'print': // deep link: #/print?code=X&template=Y (staff PIN still required)
      return { name: 'staff', tab: 'attendees', arg: `print:${q.get('code') ?? ''}:${q.get('template') ?? ''}` };
    case 'staff': {
      const tab = (parts[1] ?? 'dashboard') as StaffTab;
      if (tab === ('attendee' as StaffTab)) return { name: 'staff', tab: 'attendees', arg: parts[2] ? `code:${decodeURIComponent(parts[2])}` : undefined };
      const tabs: StaffTab[] = ['dashboard', 'attendees', 'batch', 'import', 'designer', 'printer', 'settings'];
      return { name: 'staff', tab: tabs.includes(tab) ? tab : 'dashboard', arg: parts[2] };
    }
    default:
      return { name: 'attract' };
  }
}

export function routeToHash(r: Route): string {
  switch (r.name) {
    case 'attract':
      return '#/';
    case 'confirm':
      return `#/confirm/${encodeURIComponent(r.id)}`;
    case 'staff':
      return `#/staff/${r.tab}${r.arg && !r.arg.includes(':') ? '/' + r.arg : ''}`;
    default:
      return `#/${r.name}`;
  }
}

export class App {
  // ---- reactive state --------------------------------------------------------------------------
  route = $state<Route>({ name: 'attract' });
  conn = $state<Conn>('connecting');
  sse = $state(false);
  booted = $state(false);
  needsPairing = $state(false);
  settings = $state<StationSettings>({ ...DEFAULT_SETTINGS });
  stats = $state<Stats>(emptyStats());
  printer = $state<Printer | null>(null);
  jobs = $state<PrintJob[]>([]);
  pendingOps = $state(0);
  attendeeCount = $state(0);
  /** Bumped whenever the attendee index changes (screens re-run searches). */
  dataVersion = $state(0);
  lastSync = $state<string | null>(null);
  staffUnlocked = $state(false);
  flow = $state<PrintFlow | null>(null);
  toasts = $state<Toast[]>([]);
  theme = $state<'auto' | 'light' | 'dark'>('auto');
  printPathOverride = $state<PrintPath | null>(null);
  /** This tablet's own settings (see KIOSK_PREF_KEYS). */
  kioskPrefs: Partial<StationSettings> = {};
  /** Templates and categories known to the station (for designer / walk-up pickers). */
  stationCategories = $state<string[]>([]);
  design = $state<DesignOptions | null>(null);
  savedTemplate = $state<SavedTemplate | null>(null);
  profiles = $state<MediaProfile[]>([]);
  mock = $state(false);
  pinPrompt = $state<{ reason: string; resolve: (ok: boolean) => void } | null>(null);

  // ---- non-reactive ----------------------------------------------------------------------------
  station!: Station;
  index = new AttendeeIndex<Attendee>();
  kv: KV = new MemoryKV();
  outbox!: Outbox;
  private unsub: (() => void) | null = null;
  private pinThrottle = new PinThrottle();
  private staffTimer: ReturnType<typeof setTimeout> | null = null;
  private replayTimer: ReturnType<typeof setInterval> | null = null;
  private toastSeq = 0;
  perf: Record<string, number> = {};

  /**
   * Categories for staff pickers: what the attendee data actually uses (station list, then this tablet's
   * cache), then the configured defaults — deduplicated case-insensitively, keeping the data's spelling
   * ("MEDIA" from a CSV wins over the default "Media").
   */
  eventCategories(): string[] {
    void this.dataVersion;
    const seen = new Map<string, string>();
    const add = (c: string | null | undefined) => {
      const k = c?.trim().toLowerCase();
      if (k && !seen.has(k)) seen.set(k, c!.trim());
    };
    for (const c of this.stationCategories) add(c);
    for (const a of this.allAttendees()) add(a.category);
    for (const c of Object.keys(this.stats.byCategory)) add(c);
    for (const c of this.settings.categories) add(c);
    return [...seen.values()];
  }

  /** Digits in the staff PIN once this tablet has seen it (PIN pads auto-submit at that length); 0 = unknown. */
  get pinLength(): number {
    if (this.mock) return 4; // demo PIN 1234
    const n = Number(lsGet(LS.pinLength));
    return n >= 4 && n <= 12 ? n : 0;
  }

  get printPath(): PrintPath {
    return this.printPathOverride ?? this.settings.printPath;
  }

  get eventName(): string {
    return this.settings.eventName || 'Welcome';
  }

  // ---- boot ------------------------------------------------------------------------------------
  async boot(opts: { mock?: boolean; station?: Station; kv?: KV } = {}): Promise<void> {
    const theme = lsGet(LS.theme);
    if (theme === 'light' || theme === 'dark') this.theme = theme;
    const pp = lsGet(LS.printPath);
    if (pp === 'station' || pp === 'dialog' || pp === 'usb-direct') this.printPathOverride = pp;

    this.mock = Boolean(opts.mock);
    if (opts.station) this.station = opts.station;
    else if (opts.mock) {
      const { MockStation } = await import('../mock/station.ts');
      // ?mockN=5000 sizes the demo event (perf runs); default 1,200 attendees.
      const n = Number(new URLSearchParams(globalThis.location?.search ?? '').get('mockN'));
      this.station = new MockStation(n > 0 ? { attendees: Math.min(n, 50000) } : {});
    } else this.station = new HttpStation({ token: () => lsGet(LS.token) });

    this.kv = opts.kv ?? (await openKV(this.mock ? 'orbit-badge-kiosk-mock' : 'orbit-badge-kiosk'));
    this.outbox = new Outbox(this.kv);
    this.outbox.onChange((n) => (this.pendingOps = n));
    await this.outbox.ready();
    this.pendingOps = this.outbox.pending;

    // 1) instant start from cache
    await this.loadCache();
    this.booted = true;
    if (this.printPath === 'usb-direct') void usbPrinter.reconnect();
    // 2) then the network
    void this.connect();
    this.replayTimer = setInterval(() => {
      if (this.pendingOps > 0 && this.conn !== 'offline') void this.flushOutbox();
      else if (this.conn === 'offline') void this.refresh(false);
    }, 15000);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => void this.refresh(true));
    }
  }

  /** Stop timers and realtime subscription (tests, hot reload). */
  dispose(): void {
    if (this.replayTimer) clearInterval(this.replayTimer);
    this.replayTimer = null;
    this.unsub?.();
    this.unsub = null;
    if (this.staffTimer) clearTimeout(this.staffTimer);
  }

  private async loadCache() {
    const [list, settings, design, saved, ts, prefs, profiles] = await Promise.all([
      this.kv.get<Attendee[]>('attendees'),
      this.kv.get<StationSettings>('settings'),
      this.kv.get<DesignOptions>('design'),
      this.kv.get<SavedTemplate>('template'),
      this.kv.get<string>('lastSync'),
      this.kv.get<Partial<StationSettings>>('kioskPrefs'),
      this.kv.get<MediaProfile[]>('profiles'),
    ]);
    if (prefs) this.kioskPrefs = prefs;
    if (settings || prefs) this.settings = { ...DEFAULT_SETTINGS, ...(settings ?? {}), ...this.kioskPrefs };
    if (profiles) this.profiles = profiles;
    if (design) this.design = normalizeDesign(design);
    if (saved) this.savedTemplate = saved;
    if (ts) this.lastSync = ts;
    if (list?.length) this.setAttendees(list);
  }

  private setAttendees(list: Attendee[]) {
    const t0 = performance.now();
    this.index.setAll(list);
    this.attendeeCount = list.length;
    this.dataVersion++;
    this.perf.indexMs = performance.now() - t0;
  }

  private persistAttendeesSoon = debounce(() => {
    const all: Attendee[] = [];
    // AttendeeIndex keeps insertion order; rebuild a plain array for the cache.
    for (const hit of this.allAttendees()) all.push($state.snapshot(hit) as Attendee);
    void this.kv.set('attendees', all);
  }, 1500);

  allAttendees(): Attendee[] {
    return this.index.all();
  }

  async connect(): Promise<void> {
    this.conn = 'connecting';
    const ok = await this.refresh(true);
    if (!ok) return;
    this.unsub?.();
    this.unsub = this.station.subscribe(
      (e) => this.onEvent(e),
      (c) => {
        this.sse = c;
        if (c && this.conn !== 'online') {
          this.conn = 'online';
          void this.flushOutbox();
        }
      },
    );
  }

  /** Pull state + attendees + template from the station. Returns false when unreachable. */
  async refresh(full: boolean): Promise<boolean> {
    try {
      const st = await this.station.state();
      this.settings = { ...st.settings, ...this.kioskPrefs };
      this.stats = st.stats;
      this.printer = st.printer;
      if (st.categories) this.stationCategories = st.categories;
      this.conn = 'online';
      this.needsPairing = false;
      void this.kv.set('settings', $state.snapshot(this.settings));
      if (full) {
        const t0 = performance.now();
        const list = await this.station.attendees({ limit: 50000 });
        // keep kiosk-only pending walk-ups that the station hasn't seen yet
        const pendingLocal = this.allAttendees().filter((a) => a.pending);
        this.setAttendees([...list, ...pendingLocal]);
        this.perf.syncMs = performance.now() - t0;
        void this.kv.set('attendees', list);
        this.lastSync = new Date().toISOString();
        void this.kv.set('lastSync', this.lastSync);
        void this.loadTemplate(st.templates?.map((t) => t.id));
      }
      if (this.pendingOps > 0) void this.flushOutbox();
      return true;
    } catch (e) {
      if (e instanceof StationError && e.code === 'auth') {
        this.needsPairing = true;
        this.conn = 'offline';
        if (this.route.name !== 'staff') this.go({ name: 'pair' });
        return false;
      }
      this.conn = 'offline';
      return false;
    }
  }

  /** @param known template ids the station reported (state), to skip asking for a design that doesn't exist. */
  async loadTemplate(known?: string[]): Promise<void> {
    try {
      const id = 'custom';
      if (known && !known.includes(id)) {
        // No saved design at the station (never saved, or deleted): print the base template, not a stale cache.
        if (this.savedTemplate) {
          this.savedTemplate = null;
          this.design = null;
          void this.kv.set('template', null);
          void this.kv.set('design', null);
        }
        throw new Error('no saved design');
      }
      const t = await this.station.template(id);
      if (t?.design) {
        this.savedTemplate = t;
        this.design = normalizeDesign(t.design);
        void this.kv.set('template', $state.snapshot(t));
        void this.kv.set('design', $state.snapshot(this.design));
      }
    } catch {
      /* keep cached */
    }
    try {
      this.profiles = await this.station.profiles();
      void this.kv.set('profiles', $state.snapshot(this.profiles));
    } catch {
      /* optional (kiosk tokens may not list profiles on every station build) */
    }
  }

  private onEvent(e: StationEvent) {
    switch (e.type) {
      case 'job': {
        const i = this.jobs.findIndex((j) => j.id === e.job.id);
        if (i >= 0) this.jobs[i] = e.job;
        else this.jobs = [e.job, ...this.jobs].slice(0, 100);
        if (this.flow?.job && this.flow.job.id === e.job.id) this.onFlowJob(e.job);
        break;
      }
      case 'printer':
        if (!this.printer || this.printer.id === e.printer.id || e.printer.isDefault) this.printer = e.printer;
        break;
      case 'stats':
        this.stats = e.stats;
        break;
      case 'attendee':
        this.index.upsert(e.attendee);
        this.attendeeCount = this.index.size;
        this.dataVersion++;
        if (this.flow && this.flow.attendee.id === e.attendee.id) this.flow.attendee = e.attendee;
        this.persistAttendeesSoon();
        break;
      case 'settings':
        this.settings = { ...e.settings, ...this.kioskPrefs };
        void this.kv.set('settings', $state.snapshot(this.settings));
        break;
      case 'refresh':
        if (e.what === 'attendees') this.refreshSoon(true);
        else this.refreshSoon(false);
        break;
      case 'notice':
        this.toast(e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'info', e.message, 6000);
        break;
    }
  }

  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshFull = false;
  /** Coalesce bursts of station "something changed" events into one re-fetch. */
  private refreshSoon(full: boolean) {
    this.refreshFull ||= full;
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      const f = this.refreshFull;
      this.refreshTimer = null;
      this.refreshFull = false;
      void this.refresh(f);
    }, full ? 1500 : 400);
  }

  /**
   * Save settings: station keys go to the station (shared by every kiosk), this tablet's own
   * preferences (KIOSK_PREF_KEYS) stay here. A new PIN goes through the station's PIN endpoint.
   */
  async saveSettings(patch: Partial<StationSettings> & { pin?: string }): Promise<void> {
    const { pin, ...rest } = patch;
    const local: Partial<StationSettings> = {};
    const remote: Partial<StationSettings> = {};
    for (const [k, v] of Object.entries(rest)) {
      if ((KIOSK_PREF_KEYS as readonly string[]).includes(k)) (local as Record<string, unknown>)[k] = v;
      else (remote as Record<string, unknown>)[k] = v;
    }
    if (pin) await this.station.changePin(pin);
    let fromStation: StationSettings | null = null;
    if (Object.keys(remote).length) fromStation = await this.station.saveSettings(this.station.kind === 'mock' ? rest : remote);
    if (Object.keys(local).length) {
      this.kioskPrefs = { ...this.kioskPrefs, ...local };
      await this.kv.set('kioskPrefs', $state.snapshot(this.kioskPrefs));
    }
    this.settings = { ...this.settings, ...(fromStation ?? {}), ...remote, ...this.kioskPrefs };
    void this.kv.set('settings', $state.snapshot(this.settings));
    if (pin) void this.kv.set('pinCache', makePinCache(pin));
  }

  async flushOutbox(): Promise<void> {
    if (!this.outbox || this.outbox.pending === 0) return;
    const r = await this.outbox.replay(this.station);
    if (r.registered.size) {
      for (const [temp, real] of r.registered) {
        this.index.remove(temp);
        this.index.upsert(real);
        if (this.flow?.attendee.id === temp) this.flow.attendee = real;
      }
      this.attendeeCount = this.index.size;
      this.dataVersion++;
      this.persistAttendeesSoon();
    }
    if (r.done) this.toast('ok', `Synced ${r.done} saved ${r.done === 1 ? 'action' : 'actions'}`);
    if (r.failed) this.toast('warn', `${r.failed} saved ${r.failed === 1 ? 'action was' : 'actions were'} rejected by the station`);
    if (r.stoppedOffline) this.conn = 'offline';
  }

  // ---- navigation ------------------------------------------------------------------------------
  go(r: Route): void {
    this.route = r;
    const h = routeToHash(r);
    if (typeof location !== 'undefined' && location.hash !== h) {
      try {
        history.replaceState(null, '', h + '');
      } catch {
        location.hash = h;
      }
    }
  }

  home(): void {
    this.flow = null;
    this.go({ name: 'attract' });
  }

  // ---- toasts ----------------------------------------------------------------------------------
  toast(kind: Toast['kind'], text: string, ms = 3500): void {
    const id = ++this.toastSeq;
    this.toasts = [...this.toasts, { id, kind, text }].slice(-3);
    setTimeout(() => (this.toasts = this.toasts.filter((t) => t.id !== id)), ms);
  }

  // ---- search ----------------------------------------------------------------------------------
  search(q: string, limit = 24): SearchHit<Attendee>[] {
    return this.index.search(q, limit);
  }

  attendee(id: string): Attendee | undefined {
    return this.index.get(id);
  }

  /** QR / wedge scan → attendee (local index first, station second). */
  async lookupCode(code: string): Promise<Attendee | null> {
    const local = this.index.findByCode(code);
    if (local) return local;
    if (this.conn === 'online') {
      try {
        const a = await this.station.attendeeByCode(code);
        if (a) {
          this.index.upsert(a);
          this.dataVersion++;
          return a;
        }
      } catch {
        /* fall through */
      }
    }
    return null;
  }

  // ---- PIN -------------------------------------------------------------------------------------
  /** Ask for the staff PIN (modal). Resolves true when verified. */
  askPin(reason: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.pinPrompt?.resolve(false);
      this.pinPrompt = { reason, resolve };
    });
  }

  get pinLockedMs(): number {
    return this.pinThrottle.lockedForMs;
  }

  /** Verify a PIN against the station (or the offline cache). */
  async verifyPin(pin: string): Promise<boolean> {
    if (this.pinThrottle.lockedForMs > 0) return false;
    let ok = false;
    try {
      ok = await this.station.verifyPin(pin);
      if (ok) {
        void this.kv.set('pinCache', makePinCache(pin));
        lsSet(LS.pinLength, String(pin.length));
      }
    } catch {
      ok = checkPinCache(pin, await this.kv.get<PinCache>('pinCache'));
    }
    if (ok) this.pinThrottle.ok();
    else this.pinThrottle.fail();
    return ok;
  }

  async pair(pin: string): Promise<boolean> {
    try {
      const { token } = await this.station.pair(pin, navigator.userAgent.includes('Android') ? 'Android kiosk' : 'Kiosk');
      lsSet(LS.token, token);
      lsSet(LS.pinLength, String(pin.length));
      void this.kv.set('pinCache', makePinCache(pin));
      this.needsPairing = false;
      await this.connect();
      this.home();
      return true;
    } catch (e) {
      this.toast('error', e instanceof StationError && e.code === 'auth' ? 'Wrong PIN' : `Could not reach the station: ${(e as Error).message}`);
      return false;
    }
  }

  unpair(): void {
    lsSet(LS.token, null);
    this.needsPairing = true;
    this.go({ name: 'pair' });
  }

  // ---- staff mode ------------------------------------------------------------------------------
  async enterStaff(tab: StaffTab = 'dashboard', arg?: string): Promise<void> {
    if (!this.staffUnlocked) {
      const ok = await this.askPin('Staff mode');
      if (!ok) return;
      this.staffUnlocked = true;
    }
    this.touchStaff();
    this.go({ name: 'staff', tab, arg });
  }

  touchStaff(): void {
    if (!this.staffUnlocked) return;
    if (this.staffTimer) clearTimeout(this.staffTimer);
    this.staffTimer = setTimeout(() => this.lockStaff(), this.settings.staffLockS * 1000);
  }

  lockStaff(): void {
    this.staffUnlocked = false;
    this.station?.endStaff();
    if (this.staffTimer) clearTimeout(this.staffTimer);
    this.staffTimer = null;
    if (this.route.name === 'staff') this.home();
  }

  // ---- theme -----------------------------------------------------------------------------------
  setTheme(t: 'auto' | 'light' | 'dark'): void {
    this.theme = t;
    lsSet(LS.theme, t === 'auto' ? null : t);
  }

  setPrintPathOverride(p: PrintPath | null): void {
    this.printPathOverride = p;
    lsSet(LS.printPath, p);
    if (p === 'usb-direct') void usbPrinter.reconnect();
  }

  // ---- attendee actions ------------------------------------------------------------------------
  /** Correct name/company typos (allowed fields only). Works offline (queued). */
  async fixTypo(a: Attendee, patch: Partial<Pick<Attendee, 'first' | 'last' | 'company'>>): Promise<Attendee> {
    const allowed = new Set(this.settings.editableFields);
    const clean: Partial<Attendee> = {};
    for (const [k, v] of Object.entries(patch)) if (allowed.has(k as 'first') && typeof v === 'string') (clean as Record<string, string>)[k] = v.trim();
    const local: Attendee = { ...a, ...clean };
    this.index.upsert(local);
    this.dataVersion++;
    if (!a.id.startsWith('local-')) {
      try {
        if (this.conn !== 'online') throw new StationError('offline', 0, 'network');
        const saved = await this.station.patchAttendee(a.id, clean);
        this.index.upsert(saved);
        this.persistAttendeesSoon();
        return saved;
      } catch (e) {
        if (!(e instanceof StationError) || !e.offline) throw e;
        this.conn = 'offline';
      }
    }
    await this.outbox.add({ kind: 'patch', id: a.id, patch: clean });
    this.persistAttendeesSoon();
    return local;
  }

  /** Walk-up registration. Returns the (possibly provisional, offline) attendee. */
  async register(n: NewAttendee): Promise<Attendee> {
    const cats = this.settings.walkupCategories.length ? this.settings.walkupCategories : ['Delegate'];
    const data: NewAttendee = { ...n, category: n.category && cats.includes(n.category) ? n.category : cats[0] };
    try {
      if (this.conn !== 'online') throw new StationError('offline', 0, 'network');
      const a = await this.station.register(data);
      this.index.upsert(a);
      this.attendeeCount = this.index.size;
      this.dataVersion++;
      this.persistAttendeesSoon();
      return a;
    } catch (e) {
      if (!(e instanceof StationError) || !e.offline) throw e;
      this.conn = 'offline';
      const tempId = newTempId();
      const a: Attendee = {
        id: tempId,
        code: `WLK-${tempId.slice(-6).toUpperCase()}`,
        first: data.first,
        last: data.last,
        company: data.company,
        title: data.title,
        email: data.email,
        phone: data.phone,
        category: data.category,
        printedCount: 0,
        checkedInAt: new Date().toISOString(),
        pending: true,
        source: 'walkup',
      };
      await this.outbox.add({ kind: 'register', tempId, data });
      this.index.upsert(a);
      this.attendeeCount = this.index.size;
      this.dataVersion++;
      this.persistAttendeesSoon();
      return a;
    }
  }

  /** Can this attendee print without staff? 'ok' | 'pin' | 'deny'. */
  reprintGate(a: Attendee): 'ok' | 'pin' | 'deny' {
    if (a.printedCount <= 0) return 'ok';
    const p = this.settings.reprintPolicy;
    return p === 'allow' ? 'ok' : p === 'deny' ? 'deny' : 'pin';
  }

  activeTemplateId(): string {
    const d = this.settings.defaultTemplate;
    return this.design?.baseId ?? (d && d !== 'custom' ? d : 'a6-portrait');
  }

  activeProfile(): MediaProfile | undefined {
    return this.profiles.find((p) => p.id === this.settings.defaultProfileId) ?? undefined;
  }

  renderContext(): Record<string, string> {
    return { eventName: this.settings.eventName, eventDate: this.settings.eventDate, venue: this.settings.venue, backText: this.design?.backText || this.settings.backText || '' };
  }

  /** Template id to print with: the designer's saved template, or the base template. */
  printTemplateId(): string {
    return this.savedTemplate && this.design ? 'custom' : this.activeTemplateId();
  }

  /** Check in + print. Navigates to the printing screen immediately. */
  async startPrint(a: Attendee, opts: { reprint?: boolean; copies?: number } = {}): Promise<void> {
    const t0 = performance.now();
    const path = this.printPath;
    this.flow = {
      attendee: a,
      job: null,
      via: path === 'dialog' ? 'dialog' : path === 'usb-direct' ? 'usb' : 'station',
      error: null,
      startedAt: Date.now(),
      reprint: Boolean(opts.reprint),
      requestId: newRequestId(),
    };
    this.go({ name: 'printing' });
    this.perf.tapToPrintingMs = performance.now() - t0;
    const template = this.printTemplateId();
    const profileId = this.settings.defaultProfileId ?? undefined;
    const online = this.conn === 'online' && !a.pending;

    const markLocal = () => {
      const local = { ...a, checkedInAt: a.checkedInAt ?? new Date().toISOString() };
      this.index.upsert(local);
      this.dataVersion++;
    };
    /** Record the check-in with the station, or queue it. */
    const recordCheckin = async () => {
      if (a.pending) return markLocal(); // the queued registration checks in
      if (online) {
        try {
          const r = await this.station.checkin({ id: a.id });
          this.index.upsert(r.attendee);
          this.dataVersion++;
          return;
        } catch (e) {
          if (!(e instanceof StationError) || !e.offline) return markLocal();
          this.conn = 'offline';
        }
      }
      if (!a.checkedInAt) await this.outbox.add({ kind: 'checkin', ref: { id: a.id } });
      markLocal();
    };

    // This tablet prints itself: USB (our Pantum driver) or the Android print dialog.
    if (path === 'usb-direct' || path === 'dialog') {
      void recordCheckin();
      if (path === 'usb-direct') await this.printUsb(a);
      else await this.printDialog(a);
      return;
    }

    if (!online) {
      await recordCheckin();
      if (this.settings.dialogFallback) {
        this.flow.via = 'dialog';
        await this.printDialog(a);
        return;
      }
      await this.outbox.add({ kind: 'print', attendeeId: a.id, template, copies: opts.copies, profileId, requestId: this.flow.requestId });
      this.flow.via = 'queued';
      this.go({ name: 'success' });
      return;
    }
    try {
      // Check-in and print are independent: send both at once so "Print" is accepted in one round trip.
      if (!a.checkedInAt) void this.station.checkin({ id: a.id }).then((r) => this.index.upsert(r.attendee)).catch(() => markLocal());
      const job = await this.station.print({ attendeeId: a.id, template, copies: opts.copies, profileId, requestId: this.flow.requestId });
      this.perf.printAcceptedMs = performance.now() - t0;
      if (this.flow?.attendee.id !== a.id) return;
      this.flow.job = job;
      this.onFlowJob(job);
      if (!this.sse) this.pollJob(job.id);
    } catch (e) {
      if (!this.flow) return;
      if (e instanceof StationError && e.offline) {
        this.conn = 'offline';
        markLocal();
        await this.outbox.add({ kind: 'checkin', ref: { id: a.id } });
        if (this.settings.dialogFallback) {
          this.flow.via = 'dialog';
          await this.printDialog(a);
          return;
        }
        // same requestId: if the station did get the first request, the replay won't print twice
        await this.outbox.add({ kind: 'print', attendeeId: a.id, template, copies: opts.copies, profileId, requestId: this.flow.requestId });
        this.flow.via = 'queued';
        this.go({ name: 'success' });
        return;
      }
      this.flow.error =
        e instanceof StationError && e.reason === 'already-printed'
          ? 'This badge was already printed. A staff member can reprint it for you.'
          : (e as Error).message;
    } finally {
      // A one-off staff PIN (reprint at the kiosk) must not leave staff rights behind.
      if (opts.reprint && !this.staffUnlocked) this.station.endStaff();
    }
  }

  private pollJob(id: string) {
    const tick = async () => {
      if (!this.flow?.job || this.flow.job.id !== id || isJobFinal(this.flow.job.state) || this.sse) return;
      try {
        const j = (await this.station.jobs()).find((x) => x.id === id);
        if (j) this.onFlowJob(j);
      } catch {
        /* keep polling */
      }
      setTimeout(tick, 1200);
    };
    setTimeout(tick, 1200);
  }

  private onFlowJob(job: PrintJob) {
    if (!this.flow) return;
    this.flow.job = job;
    if (job.state === 'done' && this.route.name === 'printing') this.go({ name: 'success' });
    if (job.state === 'failed' || job.state === 'canceled') this.flow.error = job.error || 'The printer reported a problem';
  }

  async retryFlow(): Promise<void> {
    const f = this.flow;
    if (!f) return;
    f.error = null;
    if (f.job && f.via === 'station') {
      try {
        const j = await this.station.retryJob(f.job.id);
        this.onFlowJob(j);
        if (!this.sse) this.pollJob(j.id);
        return;
      } catch (e) {
        f.error = (e as Error).message;
        return;
      }
    }
    if (f.via === 'usb') {
      f.job = null;
      await this.printUsb(f.attendee);
      return;
    }
    await this.startPrint(f.attendee, { reprint: f.reprint });
  }

  private renderBase(a: Attendee) {
    const prof = this.activeProfile();
    return {
      template: this.savedTemplate?.template && this.design ? (this.savedTemplate.template as Record<string, unknown>) : this.activeTemplateId(),
      design: this.design ? ($state.snapshot(this.design) as DesignOptions) : null,
      attendee: toRenderAttendee(a),
      context: this.renderContext(),
      printerMarginMm: prof?.printableMarginMm ?? 4,
      calibration: prof ? { offsetXmm: prof.offsetXmm, offsetYmm: prof.offsetYmm, scalePct: prof.scalePct } : undefined,
      prof,
    };
  }

  /** The tablet printed the badge itself: keep the local counters honest. */
  private markPrinted(a: Attendee) {
    const local = { ...a, printedCount: a.printedCount + 1, lastPrintedAt: new Date().toISOString(), checkedInAt: a.checkedInAt ?? new Date().toISOString() };
    this.index.upsert(local);
    this.dataVersion++;
    this.persistAttendeesSoon();
    if (this.flow) this.flow.attendee = local;
  }

  /** usb-direct: render at 600 dpi + encode in the worker, then write over WebUSB. */
  async printUsb(a: Attendee): Promise<void> {
    const f = this.flow;
    if (!f) return;
    const job: PrintJob = { id: `usb-${Date.now().toString(36)}`, attendeeId: a.id, attendeeName: `${a.first} ${a.last}`, state: 'rendering', printer: 'usb-direct', createdAt: new Date().toISOString() };
    f.job = job;
    try {
      const { render } = await import('./renderer.ts');
      const { prof, ...base } = this.renderBase(a);
      const t0 = performance.now();
      const r = await render({ ...base, mode: 'pantum', pantum: { profile: prof ? ($state.snapshot(prof) as MediaProfile) : null } });
      this.perf.usbEncodeMs = performance.now() - t0;
      if (!r.job) throw new Error('The driver produced no data');
      if (this.flow !== f) return;
      f.job = { ...job, state: 'sending' };
      await usbPrinter.write(r.job, (x) => {
        if (x >= 1 && this.flow === f && f.job) f.job = { ...f.job, state: 'printing' };
      });
      if (this.flow !== f) return;
      // One-way stream: all bytes accepted = the printer has the job (first page ~8 s cold).
      f.job = { ...job, state: 'printing' };
      this.markPrinted(a);
      setTimeout(() => {
        if (this.flow === f && f.job) this.onFlowJob({ ...f.job, state: 'done' });
      }, 2500);
    } catch (e) {
      if (this.flow === f) {
        f.job = { ...job, state: 'failed', error: (e as Error).message };
        f.error = `USB printer: ${(e as Error).message}`;
      }
    }
  }

  private async printDialog(a: Attendee) {
    try {
      const { render } = await import('./renderer.ts');
      const { printViaDialog } = await import('./print-dialog.ts');
      const { prof: _p, ...base } = this.renderBase(a);
      const r = await render({ ...base, mode: 'print', dpi: 300 });
      await printViaDialog([r.png!], { widthMm: r.pageMm!.width, heightMm: r.pageMm!.height }, `${a.first} ${a.last}`);
      this.markPrinted(a);
      this.go({ name: 'success' });
    } catch (e) {
      if (this.flow) this.flow.error = `Print dialog failed: ${(e as Error).message}`;
    }
  }
}

export function toRenderAttendee(a: Attendee) {
  return {
    code: a.code,
    first: a.first,
    last: a.last,
    company: a.company,
    title: a.title,
    category: a.category,
    email: a.email,
    phone: a.phone,
    extra: a.extra ? { ...a.extra } : undefined,
  };
}

function debounce(fn: () => void, ms: number): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return () => {
    if (t) clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      fn();
    }, ms);
  };
}

export const app = new App();
