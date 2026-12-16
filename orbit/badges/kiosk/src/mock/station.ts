/**
 * In-browser mock of the badge station (`?mock=1`). Implements the full Station interface with
 * demo data and simulated print jobs (queued → rendering → sending → printing → done, ~3 s), so
 * the kiosk can be developed, screenshotted, demoed and used for staff training with no station
 * and no printer. `setOffline(true)` simulates the station dropping off the network.
 */
import { importAttendeesCsv } from '../../../core/src/csv.ts';
import type { CheckinResult, ColumnMapping, DiscoveryResult, NewAttendee, PrintRequest, Station } from '../lib/station.ts';
import { StationError } from '../lib/station.ts';
import { DEFAULT_SETTINGS } from '../lib/normalize.ts';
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
  Stats,
} from '../lib/types.ts';
import { BP2310_OPTIONS, makeAttendees, makePrinters, makeProfiles } from './data.ts';
import { PANTUM_DIRECT_OPTIONS } from '../lib/pantum-map.ts';

export interface MockOptions {
  attendees?: number;
  /** Multiply all simulated delays (0 = instant, for tests). */
  speed?: number;
  latencyMs?: number;
  pin?: string;
  setTimeout?: (fn: () => void, ms: number) => unknown;
}

const clone = <T,>(v: T): T => structuredClone(v);

export class MockStation implements Station {
  readonly kind = 'mock' as const;
  private people: Attendee[];
  private byId = new Map<string, Attendee>();
  private jobList: PrintJob[] = [];
  private printerList: Printer[] = makePrinters();
  private profileList: MediaProfile[] = makeProfiles();
  private templates = new Map<string, SavedTemplate>();
  private cfg: StationSettings;
  private listeners = new Set<(e: StationEvent) => void>();
  private statusListeners = new Set<(c: boolean) => void>();
  private nextJob = 1001;
  private nextId = 50000;
  private prints = 0;
  private errors: Stats['recentErrors'] = [];
  private offline = false;
  private failNext: string | null = null;
  private speed: number;
  private latency: number;
  private pin: string;
  private st: (fn: () => void, ms: number) => unknown;

  constructor(o: MockOptions = {}) {
    this.people = makeAttendees(o.attendees ?? 1200);
    for (const a of this.people) this.byId.set(a.id, a);
    this.speed = o.speed ?? 1;
    this.latency = o.latencyMs ?? 60;
    this.pin = o.pin ?? '1234';
    this.st = o.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.cfg = {
      ...DEFAULT_SETTINGS,
      eventName: 'Orbit Summit 2026',
      eventDate: '16–17 December 2026',
      venue: 'Jio World Centre, Mumbai',
      walkupCategories: ['Delegate', 'Media'],
      defaultProfileId: 'mp2',
      backText: 'Wi-Fi  OrbitSummit · password  orbit2026\nKeynote 10:00 · Hall A\nLunch 13:00 · Level 2 Foyer\nHelp desk next to the main entrance',
    };
    this.prints = this.people.reduce((s, a) => s + a.printedCount, 0);
    for (let i = 0; i < 6; i++) {
      const a = this.people[(i * 17 + 5) % this.people.length]!;
      this.jobList.push({ id: String(this.nextJob++), attendeeId: a.id, attendeeName: `${a.first} ${a.last}`, template: 'a6-portrait', state: 'done', printer: 'p1', attempts: 1, createdAt: new Date(Date.now() - (6 - i) * 60000).toISOString() });
    }
    this.errors.push({ at: new Date(Date.now() - 22 * 60000).toISOString(), message: 'Paper jam in manual feed — cleared by staff', jobId: '1003' });
  }

  // ---- simulation controls -------------------------------------------------------------------
  setOffline(v: boolean): void {
    this.offline = v;
    for (const l of this.statusListeners) l(!v);
  }
  get isOffline(): boolean {
    return this.offline;
  }
  /** Make the next print job fail with this message (training: "what to do when the printer jams"). */
  failNextJob(message = 'Out of paper (manual feed)'): void {
    this.failNext = message;
  }
  setToner(p: number): void {
    const pr = this.printerList[0]!;
    pr.tonerPercent = p;
    pr.tonerLow = p < 15;
    pr.summary = pr.tonerLow ? `Toner low (${p}%)` : 'Ready';
    this.emit({ type: 'printer', printer: clone(pr) });
  }

  private async net<T>(fn: () => T, ms = this.latency): Promise<T> {
    if (this.offline) {
      await this.wait(Math.min(ms, 30));
      throw new StationError('Station unreachable (simulated)', 0, 'network');
    }
    await this.wait(ms);
    return clone(fn());
  }
  private wait(ms: number): Promise<void> {
    const d = ms * this.speed;
    return d <= 0 ? Promise.resolve() : new Promise((r) => this.st(() => r(), d));
  }
  private emit(e: StationEvent) {
    if (this.offline) return;
    for (const l of this.listeners) l(clone(e));
  }
  private stats(): Stats {
    const byCategory: Stats['byCategory'] = {};
    let checkedIn = 0;
    let printed = 0;
    for (const a of this.people) {
      const c = a.category ?? 'Other';
      const b = (byCategory[c] ??= { total: 0, checkedIn: 0 });
      b.total++;
      if (a.checkedInAt) {
        b.checkedIn++;
        checkedIn++;
      }
      if (a.printedCount > 0) printed++;
    }
    const queue = this.jobList.filter((j) => !['done', 'failed', 'canceled'].includes(j.state)).length;
    return { total: this.people.length, checkedIn, printed, prints: this.prints, queue, byCategory, recentErrors: this.errors.slice(-5).reverse() };
  }
  private need(id: string): Attendee {
    const a = this.byId.get(id);
    if (!a) throw new StationError('Attendee not found', 404, 'http');
    return a;
  }

  // ---- Station API -----------------------------------------------------------------------------
  pair(pin: string) {
    return this.net(() => {
      if (pin !== this.pin) throw new StationError('Wrong PIN', 401, 'auth');
      return { token: 'mock-token-' + Math.random().toString(36).slice(2) };
    });
  }
  /** Like the real station: a verified staff PIN grants staff rights (reprints) until endStaff(). */
  private staff = false;
  private requests = new Map<string, PrintJob>();
  verifyPin(pin: string) {
    return this.net(() => {
      const ok = pin === this.pin;
      if (ok) this.staff = true;
      return ok;
    }, 40);
  }
  endStaff() {
    this.staff = false;
  }
  changePin(pin: string) {
    return this.net(() => {
      if (!/^\d{4,12}$/.test(pin)) throw new StationError('PIN must be 4-12 digits', 400, 'http');
      this.pin = pin;
    });
  }
  state(): Promise<StationState> {
    return this.net(() => ({ stationName: 'Mock station', version: 'mock', settings: this.cfg, stats: this.stats(), printer: this.printerList.find((p) => p.isDefault) ?? null, serverTime: new Date().toISOString() }));
  }
  attendees(o: { q?: string; category?: string; limit?: number } = {}) {
    return this.net(() => {
      let list = this.people;
      if (o.category) list = list.filter((a) => a.category === o.category);
      if (o.q) {
        const q = o.q.toLowerCase();
        list = list.filter((a) => `${a.first} ${a.last} ${a.company ?? ''} ${a.code}`.toLowerCase().includes(q));
      }
      return list.slice(0, o.limit ?? 50000);
    }, 150);
  }
  attendeeByCode(code: string) {
    return this.net(() => this.people.find((a) => a.code.toLowerCase() === code.toLowerCase()) ?? null);
  }
  register(n: NewAttendee & { clientId?: string }) {
    return this.net(() => {
      if (!n.first?.trim() && !n.last?.trim()) throw new StationError('Name required', 400, 'http');
      const id = String(this.nextId++);
      const a: Attendee = {
        id,
        code: `WLK-${id}`,
        first: n.first.trim(),
        last: n.last.trim(),
        company: n.company?.trim() || undefined,
        title: n.title?.trim() || undefined,
        email: n.email?.trim() || undefined,
        phone: n.phone?.trim() || undefined,
        category: n.category || this.cfg.walkupCategories[0] || 'Delegate',
        printedCount: 0,
        checkedInAt: new Date().toISOString(),
        source: 'walkup',
      };
      this.people.push(a);
      this.byId.set(id, a);
      this.emit({ type: 'attendee', attendee: a });
      this.emit({ type: 'stats', stats: this.stats() });
      return a;
    });
  }
  patchAttendee(id: string, patch: Partial<Attendee>) {
    return this.net(() => {
      const a = this.need(id);
      for (const k of ['first', 'last', 'company', 'title', 'category', 'email', 'phone'] as const) {
        if (patch[k] !== undefined) (a as unknown as Record<string, unknown>)[k] = patch[k];
      }
      if (patch.checkedInAt !== undefined) a.checkedInAt = patch.checkedInAt;
      a.updatedAt = new Date().toISOString();
      this.emit({ type: 'attendee', attendee: a });
      return a;
    });
  }
  checkin(ref: { code?: string; id?: string }): Promise<CheckinResult> {
    return this.net(() => {
      const a = ref.id ? this.byId.get(ref.id) : this.people.find((x) => x.code.toLowerCase() === (ref.code ?? '').toLowerCase());
      if (!a) throw new StationError('Attendee not found', 404, 'http');
      const already = Boolean(a.checkedInAt);
      if (!already) a.checkedInAt = new Date().toISOString();
      this.emit({ type: 'attendee', attendee: a });
      this.emit({ type: 'stats', stats: this.stats() });
      return { attendee: a, alreadyCheckedIn: already };
    });
  }
  print(req: PrintRequest) {
    return this.net(() => {
      const dup = req.requestId ? this.requests.get(req.requestId) : undefined;
      if (dup) return dup;
      const a = this.need(req.attendeeId);
      if (a.printedCount > 0 && !this.staff) {
        throw new StationError('This badge was already printed — ask staff for a reprint.', 409, 'http', { error: 'already printed', code: 'already-printed' });
      }
      const pr = this.printerList.find((p) => p.isDefault) ?? this.printerList[0]!;
      const job: PrintJob = { id: String(this.nextJob++), attendeeId: a.id, attendeeName: `${a.first} ${a.last}`, template: req.template ?? this.cfg.defaultTemplate, state: 'queued', printer: pr.id, attempts: 1, createdAt: new Date().toISOString() };
      this.jobList.push(job);
      if (this.jobList.length > 300) this.jobList.splice(0, this.jobList.length - 300);
      if (req.requestId) this.requests.set(req.requestId, job);
      this.runJob(job, a, pr);
      return job;
    }, 90);
  }
  printBatch(req: { attendeeIds: string[]; template?: string; profileId?: string }) {
    return this.net(() => {
      const list = req.attendeeIds.map((id) => this.need(id));
      if (!list.length) throw new StationError('nothing to print', 400, 'http');
      const pr = this.printerList.find((p) => p.isDefault) ?? this.printerList[0]!;
      const job: PrintJob = { id: String(this.nextJob++), kind: 'batch', attendeeName: `Sheet · ${list.map((a) => a.first).join(', ')}`, template: req.template ?? this.cfg.defaultTemplate, state: 'queued', printer: pr.id, attempts: 1, createdAt: new Date().toISOString() };
      this.jobList.push(job);
      this.runJob(job, list, pr);
      return [job];
    }, 90);
  }
  private runJob(job: PrintJob, who: Attendee | Attendee[], pr: Printer) {
    const people = Array.isArray(who) ? who : [who];
    const fail = this.failNext;
    this.failNext = null;
    // Jobs run one at a time on the printer like the real queue.
    const busyAhead = this.jobList.filter((j) => j !== job && ['queued', 'rendering', 'sending', 'printing'].includes(j.state)).length;
    const steps: Array<[PrintJob['state'], number]> = [
      ['rendering', 250 + busyAhead * 2600],
      ['sending', 450],
      ['printing', 500],
      [fail ? 'failed' : 'done', 1900],
    ];
    let t = 0;
    for (const [state, d] of steps) {
      t += d;
      this.st(() => {
        job.state = state;
        job.updatedAt = new Date().toISOString();
        if (state === 'printing') {
          pr.state = 'processing';
          pr.summary = 'Printing';
          this.emit({ type: 'printer', printer: pr });
        }
        if (state === 'failed') {
          job.error = fail;
          this.errors.push({ at: job.updatedAt, message: fail!, jobId: job.id });
          pr.state = 'stopped';
          pr.mediaEmpty = /paper/i.test(fail ?? '');
          pr.summary = fail ?? 'Error';
          this.emit({ type: 'printer', printer: pr });
          this.st(() => {
            pr.state = 'idle';
            pr.mediaEmpty = false;
            pr.summary = 'Ready';
            this.emit({ type: 'printer', printer: pr });
          }, 8000 * this.speed);
        }
        if (state === 'done') {
          for (const a of people) {
            a.printedCount++;
            a.lastPrintedAt = job.updatedAt;
            if (!a.checkedInAt && job.kind !== 'batch') a.checkedInAt = job.updatedAt;
            this.prints++;
            this.emit({ type: 'attendee', attendee: a });
          }
          if (pr.tonerPercent != null) pr.tonerPercent = Math.max(0, pr.tonerPercent - (this.prints % 7 === 0 ? 1 : 0));
          pr.state = 'idle';
          pr.summary = pr.tonerPercent != null && pr.tonerPercent < 15 ? `Toner low (${pr.tonerPercent}%)` : 'Ready';
          this.emit({ type: 'printer', printer: pr });
        }
        this.emit({ type: 'job', job });
        this.emit({ type: 'stats', stats: this.stats() });
      }, t * this.speed);
    }
  }
  jobs() {
    return this.net(() => this.jobList.slice(-100).reverse());
  }
  retryJob(id: string) {
    return this.net(() => {
      const j = this.jobList.find((x) => x.id === id);
      if (!j) throw new StationError('Job not found', 404, 'http');
      const a: Attendee = j.attendeeId ? this.need(j.attendeeId) : { id: '__sys', code: 'SYS', first: j.attendeeName ?? 'Job', last: '', printedCount: 0 };
      const pr = this.printerList.find((p) => p.id === j.printer) ?? this.printerList[0]!;
      j.state = 'queued';
      j.error = null;
      j.attempts = (j.attempts ?? 1) + 1;
      this.runJob(j, a, pr);
      return j;
    });
  }
  importCsv(csv: string, mapping: ColumnMapping, o: { dryRun?: boolean } = {}): Promise<ImportResult> {
    return this.net(() => {
      const r = importAttendeesCsv(csv, { mapping, makeCode: (i) => `IMP-${String(this.nextId + i).padStart(5, '0')}` });
      let created = 0;
      let updated = 0;
      for (const x of r.attendees) {
        const existing = this.people.find((a) => a.code === x.code);
        if (existing) {
          updated++;
          if (!o.dryRun) Object.assign(existing, { ...x, extra: undefined });
        } else {
          created++;
          if (!o.dryRun) {
            const a: Attendee = { id: String(this.nextId++), code: x.code, first: x.first ?? '', last: x.last ?? '', company: x.company, title: x.title, category: x.category, email: x.email, phone: x.phone, printedCount: 0, checkedInAt: null, source: 'import' };
            this.people.push(a);
            this.byId.set(a.id, a);
          }
        }
      }
      if (!o.dryRun) this.emit({ type: 'stats', stats: this.stats() });
      return { created, updated, skipped: r.skipped.length, errors: r.skipped.map((s) => `Row ${s.row}: ${s.reason}`) };
    }, 300);
  }
  printers() {
    return this.net(() => this.printerList);
  }
  discover(): Promise<DiscoveryResult> {
    return this.net(
      () => ({
        recommendation: 'Use backend usb-direct with /dev/usb/lp0 (BP2310 series) — our own driver, no CUPS needed. Do not also print to it through the CUPS queue "Pantum_BP2310".',
        found: [
        { backend: 'usb-direct', name: 'Pantum BP2310 series', uri: '/dev/usb/lp0', makeAndModel: 'BP2310 series', deviceId: 'MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 series;CLS:PRINTER;', source: 'usb-direct', supported: true },
        { backend: 'cups', name: 'Pantum_BP2310', queue: 'Pantum_BP2310', uri: 'usb://Pantum/BP2310%20Series?serial=CN8D12345', makeAndModel: 'Pantum BP2310 Series', deviceId: this.printerList[0]!.deviceId, source: 'cups', configured: true },
        { backend: 'cups', name: 'Pantum BP2310 Series (USB, no queue yet)', deviceUri: 'usb://Pantum/BP2310%20Series?serial=CN8D99999', makeAndModel: 'Pantum BP2310 Series', deviceId: 'MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;CLS:PRINTER;', source: 'usb' },
        { backend: 'ipp', name: 'HP LaserJet M110w (Wi-Fi)', uri: 'ipp://192.168.1.44:631/ipp/print', makeAndModel: 'HP LaserJet M110w', source: 'mdns' },
      ] satisfies DiscoveredPrinter[],
      }),
      1200,
    );
  }
  addPrinter(p: { backend: PrinterBackend; queue?: string; uri?: string; name?: string; isDefault?: boolean }) {
    return this.net(() => {
      const existing = this.printerList.find((x) => (p.queue && x.queue === p.queue) || (p.uri && x.uri === p.uri));
      if (existing) return existing;
      const pr: Printer = { id: `p${this.printerList.length + 1}`, name: p.name ?? p.queue ?? p.uri ?? 'Printer', backend: p.backend, queue: p.queue, uri: p.uri, state: 'idle', summary: 'Ready', tonerPercent: p.backend === 'virtual' ? null : 80, acceptingJobs: true, isDefault: false };
      this.printerList.push(pr);
      if (p.isDefault) this.setDefault(pr.id);
      return pr;
    }, 500);
  }
  private setDefault(id: string) {
    for (const x of this.printerList) x.isDefault = x.id === id;
  }
  cupsSetup(p: { deviceUri: string; model?: string }) {
    return this.net(() => {
      const queue = 'Pantum_BP2310_2';
      const command = `sudo lpadmin -p ${queue} -E -v '${p.deviceUri}' -m '${p.model ?? 'Pantum/Pantum BP2310 Series.ppd'}' -o PageSize=A4`;
      return { ok: false, command, output: 'Station has no lpadmin rights — run this command on the station box, then press Discover again.', queue };
    }, 400);
  }
  updatePrinter(id: string, patch: Partial<Printer>) {
    return this.net(() => {
      const pr = this.printerList.find((x) => x.id === id);
      if (!pr) throw new StationError('Printer not found', 404, 'http');
      if (patch.isDefault) this.setDefault(id);
      if (patch.name) pr.name = patch.name;
      this.emit({ type: 'printer', printer: pr });
      return pr;
    });
  }
  printerOptions(id: string): Promise<DriverOption[]> {
    return this.net(() => {
      const pr = this.printerList.find((x) => x.id === id);
      if (!pr) throw new StationError('Printer not found', 404, 'http');
      return pr.backend === 'cups' ? BP2310_OPTIONS : pr.backend === 'usb-direct' ? PANTUM_DIRECT_OPTIONS : [];
    }, 250);
  }
  private sysJob(id: string, name: string) {
    const pr = this.printerList.find((x) => x.id === id) ?? this.printerList[0]!;
    const job: PrintJob = { id: String(this.nextJob++), attendeeName: name, template: name, state: 'queued', printer: pr.id, attempts: 1, createdAt: new Date().toISOString() };
    this.jobList.push(job);
    const fake: Attendee = { id: '__sys', code: 'SYS', first: name, last: '', printedCount: 0 };
    this.runJob(job, fake, pr);
    return job;
  }
  testPrint(id: string, _profileId?: string) {
    return this.net(() => this.sysJob(id, 'Test page'));
  }
  calibrationPage(id: string, _profileId: string) {
    return this.net(() => this.sysJob(id, 'Calibration page'));
  }
  profiles() {
    return this.net(() => this.profileList);
  }
  saveProfile(p: MediaProfile) {
    return this.net(() => {
      const isNew = !p.id || p.id.startsWith('new-');
      const saved: MediaProfile = { ...clone(p), id: isNew ? `mp${Date.now().toString(36)}` : p.id, updatedAt: new Date().toISOString() };
      const i = this.profileList.findIndex((x) => x.id === saved.id);
      if (i >= 0) this.profileList[i] = saved;
      else this.profileList.push(saved);
      return saved;
    });
  }
  deleteProfile(id: string) {
    return this.net(() => {
      this.profileList = this.profileList.filter((p) => p.id !== id);
    });
  }
  importProfiles(json: unknown) {
    return this.net(() => {
      const arr = Array.isArray(json) ? json : json && typeof json === 'object' && Array.isArray((json as { profiles?: unknown }).profiles) ? (json as { profiles: unknown[] }).profiles : [json];
      const added: MediaProfile[] = [];
      for (const x of arr) {
        if (!x || typeof x !== 'object') continue;
        const p = { ...(x as MediaProfile), id: `mp${Date.now().toString(36)}${added.length}` };
        this.profileList.push(p);
        added.push(p);
      }
      return added;
    });
  }
  exportProfile(id: string) {
    return this.net(() => {
      const p = this.profileList.find((x) => x.id === id);
      if (!p) throw new StationError('Profile not found', 404, 'http');
      return { format: 'orbit-media-profile', version: 1, profile: { ...p, id: undefined } };
    });
  }
  settings() {
    return this.net(() => this.cfg);
  }
  saveSettings(s: Partial<StationSettings> & { pin?: string }) {
    return this.net(() => {
      const { pin, ...rest } = s;
      if (pin) this.pin = pin;
      this.cfg = { ...this.cfg, ...rest };
      this.emit({ type: 'settings', settings: this.cfg });
      return this.cfg;
    });
  }
  template(id: string) {
    return this.net(() => this.templates.get(id) ?? null);
  }
  saveTemplate(t: SavedTemplate) {
    return this.net(() => {
      const saved = { ...t, updatedAt: new Date().toISOString() };
      this.templates.set(t.id, saved);
      return saved;
    });
  }
  subscribe(onEvent: (e: StationEvent) => void, onStatus: (connected: boolean) => void) {
    this.listeners.add(onEvent);
    this.statusListeners.add(onStatus);
    this.st(() => onStatus(!this.offline), 10 * this.speed);
    return () => {
      this.listeners.delete(onEvent);
      this.statusListeners.delete(onStatus);
    };
  }
}
