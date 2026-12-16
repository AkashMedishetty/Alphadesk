/**
 * Tolerant decoders for station JSON. The station stores rows in snake_case (SPEC data model) and
 * may return either that or camelCase; every reader here accepts both and fills safe defaults, so a
 * slightly different station build never crashes the kiosk at the venue.
 */
import type {
  Attendee,
  DriverOption,
  MediaProfile,
  PrintJob,
  Printer,
  StationSettings,
  StationState,
  Stats,
  JobState,
  DiscoveredPrinter,
  ImportResult,
} from './types.ts';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read `camelKey` or its snake_case twin. */
export function pick(o: Obj, key: string): unknown {
  if (key in o) return o[key];
  const snake = key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
  return o[snake];
}

const str = (v: unknown): string | undefined =>
  v === undefined || v === null ? undefined : typeof v === 'string' ? v : String(v);
const num = (v: unknown, d = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};
const optNum = (v: unknown): number | null => {
  const n = num(v, NaN);
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown, d = false): boolean =>
  typeof v === 'boolean' ? v : v === 1 || v === '1' || v === 'true' ? true : v === 0 || v === '0' || v === 'false' ? false : d;

/** Unwrap `{items:[…]}`, `{attendees:[…]}`, `{data:[…]}` or a bare array. */
export function listOf(v: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v)) {
    for (const k of [...keys, 'items', 'data', 'results']) {
      const x = v[k];
      if (Array.isArray(x)) return x;
    }
  }
  return [];
}

function parseExtra(v: unknown): Attendee['extra'] {
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v) as unknown;
      return isObj(p) ? (p as Attendee['extra']) : undefined;
    } catch {
      return undefined;
    }
  }
  return isObj(v) ? (v as Attendee['extra']) : undefined;
}

export function normalizeAttendee(v: unknown): Attendee | null {
  if (!isObj(v)) return null;
  const code = str(pick(v, 'code'));
  const id = str(pick(v, 'id')) ?? code;
  if (!id || !code) return null;
  const a: Attendee = {
    id,
    code,
    first: str(pick(v, 'first')) ?? str(pick(v, 'firstName')) ?? '',
    last: str(pick(v, 'last')) ?? str(pick(v, 'lastName')) ?? '',
    printedCount: num(pick(v, 'printedCount')),
    checkedInAt: str(pick(v, 'checkedInAt')) ?? null,
    lastPrintedAt: str(pick(v, 'lastPrintedAt')) ?? null,
  };
  for (const k of ['company', 'title', 'category', 'email', 'phone', 'source', 'updatedAt'] as const) {
    const x = str(pick(v, k));
    if (x) a[k] = x;
  }
  const extra = parseExtra(pick(v, 'extra'));
  if (extra && Object.keys(extra).length) a.extra = extra;
  if (v.pending === true) a.pending = true;
  return a;
}

export function normalizeAttendees(v: unknown): Attendee[] {
  const out: Attendee[] = [];
  for (const x of listOf(v, 'attendees')) {
    const a = normalizeAttendee(x);
    if (a) out.push(a);
  }
  return out;
}

const JOB_STATES: JobState[] = ['queued', 'rendering', 'sending', 'printing', 'done', 'failed', 'held', 'canceled'];

export function normalizeJob(v: unknown): PrintJob | null {
  if (!isObj(v)) return null;
  const inner = isObj(v.job) ? v.job : v;
  const id = str(pick(inner, 'id')) ?? str(pick(inner, 'jobId'));
  if (!id) return null;
  let state = (str(pick(inner, 'state')) ?? 'queued').toLowerCase();
  if (state === 'completed') state = 'done';
  if (state === 'cancelled') state = 'canceled';
  if (state === 'error') state = 'failed';
  return {
    id,
    attendeeId: str(pick(inner, 'attendeeId')),
    attendeeName:
      str(pick(inner, 'attendeeName')) ??
      (isObj(inner.attendee) ? `${str(inner.attendee.first) ?? ''} ${str(inner.attendee.last) ?? ''}`.trim() || undefined : undefined),
    template: str(pick(inner, 'template')),
    state: (JOB_STATES as string[]).includes(state) ? (state as JobState) : 'queued',
    printer: str(pick(inner, 'printer')) ?? str(pick(inner, 'printerId')),
    error: str(pick(inner, 'error')) ?? null,
    message: str(pick(inner, 'message')) ?? null,
    kind: str(pick(inner, 'kind')),
    attempts: num(pick(inner, 'attempts')),
    createdAt: str(pick(inner, 'createdAt')),
    updatedAt: str(pick(inner, 'updatedAt')),
  };
}

export function isJobFinal(s: JobState): boolean {
  return s === 'done' || s === 'failed' || s === 'canceled';
}

export function normalizePrinter(v: unknown): Printer | null {
  if (!isObj(v)) return null;
  const st = isObj(v.status) ? { ...v, ...v.status } : v;
  const id = str(pick(st, 'id')) ?? str(pick(st, 'queue')) ?? str(pick(st, 'uri'));
  if (!id) return null;
  const rawState = (str(pick(st, 'state')) ?? str(pick(st, 'lastState')) ?? 'unknown').toLowerCase();
  const offline = bool(pick(st, 'offline'));
  const state: Printer['state'] = offline
    ? 'offline'
    : rawState.includes('idle')
    ? 'idle'
    : rawState.includes('process') || rawState.includes('print')
      ? 'processing'
      : rawState.includes('stop')
        ? 'stopped'
        : rawState.includes('offline') || rawState.includes('unreach')
          ? 'offline'
          : 'unknown';
  const backend = (str(pick(st, 'backend')) ?? 'ipp') as Printer['backend'];
  let toner = optNum(pick(st, 'tonerPercent'));
  if (toner === null && Array.isArray(st.markers)) {
    const m = (st.markers as unknown[]).find((x) => isObj(x) && optNum(x.level) !== null) as Obj | undefined;
    if (m) toner = optNum(m.level);
  }
  const arr = (x: unknown): unknown[] | undefined => {
    if (typeof x === 'string') {
      try {
        const p = JSON.parse(x) as unknown;
        return Array.isArray(p) ? p : undefined;
      } catch {
        return undefined;
      }
    }
    return Array.isArray(x) ? x : undefined;
  };
  return {
    id,
    name: str(pick(st, 'name')) ?? str(pick(st, 'queue')) ?? id,
    backend: ['cups', 'ipp', 'usb-direct', 'virtual'].includes(backend) ? backend : 'ipp',
    queue: str(pick(st, 'queue')),
    uri: str(pick(st, 'uri')),
    deviceId: str(pick(st, 'deviceId')) ?? (isObj(st.device) ? str(st.device.raw) : undefined),
    isDefault: bool(pick(st, 'isDefault')),
    state,
    summary: str(pick(st, 'summary')),
    tonerPercent: toner,
    tonerLow: bool(pick(st, 'tonerLow')),
    mediaEmpty: bool(pick(st, 'mediaEmpty')),
    mediaJam: bool(pick(st, 'mediaJam')),
    doorOpen: bool(pick(st, 'doorOpen')),
    acceptingJobs: bool(pick(st, 'acceptingJobs'), true),
    makeAndModel: str(pick(st, 'makeAndModel')),
    formats: arr(pick(st, 'formats'))?.map(String),
    resolutions: arr(pick(st, 'resolutions'))?.map((x) => num(x)).filter(Boolean),
    marginsMm: marginOf(pick(st, 'marginsMm')),
  };
}

/** A single printable-margin figure: a number, or the largest side of `{top,right,bottom,left}`. */
function marginOf(v: unknown): number | undefined {
  if (isObj(v)) {
    const sides = ['top', 'right', 'bottom', 'left'].map((k) => optNum(v[k])).filter((x): x is number => x !== null);
    return sides.length ? Math.max(...sides) : undefined;
  }
  return optNum(v) ?? undefined;
}

export function normalizeDiscovered(v: unknown): DiscoveredPrinter | null {
  if (!isObj(v)) return null;
  const name = str(pick(v, 'name')) ?? str(pick(v, 'queue')) ?? str(pick(v, 'makeAndModel')) ?? str(pick(v, 'uri'));
  if (!name) return null;
  const backend = (str(pick(v, 'backend')) ?? (pick(v, 'queue') ? 'cups' : 'ipp')) as DiscoveredPrinter['backend'];
  const source = (str(pick(v, 'source')) ?? (backend === 'cups' ? 'cups' : 'mdns')) as DiscoveredPrinter['source'];
  return {
    backend,
    name,
    queue: str(pick(v, 'queue')),
    uri: str(pick(v, 'uri')),
    deviceUri: str(pick(v, 'deviceUri')),
    deviceId: str(pick(v, 'deviceId')),
    makeAndModel: str(pick(v, 'makeAndModel')),
    source,
    configured: bool(pick(v, 'configured')),
  };
}

/**
 * The station's discovery answer `{cups:{queues,usbDevices}, usbDirect[], mdns[], configured[], recommendation}`
 * (or a flat list from older builds) → one list for the setup screen.
 */
export function normalizeDiscovery(v: unknown): { found: DiscoveredPrinter[]; recommendation?: string } {
  if (!isObj(v) || !('cups' in v || 'usbDirect' in v || 'mdns' in v)) {
    return { found: listOf(v, 'printers', 'found').map(normalizeDiscovered).filter((p): p is DiscoveredPrinter => !!p) };
  }
  const configured = listOf(v.configured).filter(isObj);
  const isConfigured = (backend: string, key: string | undefined) =>
    !!key && configured.some((c) => c.backend === backend && (c.queue === key || c.uri === key));
  const found: DiscoveredPrinter[] = [];
  for (const d of listOf(v.usbDirect).filter(isObj)) {
    const path = str(d.path);
    if (!path) continue;
    found.push({
      backend: 'usb-direct',
      source: 'usb-direct',
      name: [str(d.manufacturer), str(d.model)].filter(Boolean).join(' ') || `USB printer ${path}`,
      uri: path,
      deviceId: str(d.deviceId),
      makeAndModel: str(d.model),
      supported: bool(d.supported),
      configured: isConfigured('usb-direct', path),
    });
  }
  const cups = isObj(v.cups) ? v.cups : {};
  for (const q of listOf(cups.queues).filter(isObj)) {
    const queue = str(q.queue);
    if (!queue) continue;
    found.push({ backend: 'cups', source: 'cups', name: queue.replace(/_/g, ' '), queue, deviceUri: str(q.uri), configured: isConfigured('cups', queue) });
  }
  for (const u of listOf(cups.usbDevices).filter(isObj)) {
    if (u.hasQueue === true) continue;
    const id = isObj(u.id) ? u.id : undefined;
    found.push({
      backend: 'cups',
      source: 'usb',
      name: str(u.makeAndModel) ?? str(u.info) ?? str(u.uri) ?? 'USB printer',
      deviceUri: str(u.uri),
      deviceId: str(u.deviceId) ?? (id ? str(id.raw) : undefined),
      makeAndModel: str(u.makeAndModel),
      setupCommand: str(u.setupCommand),
      queue: str(u.suggestedQueue),
    });
  }
  for (const m of listOf(v.mdns).filter(isObj)) {
    const uri = str(m.uri);
    if (!uri) continue;
    const txt = isObj(m.txt) ? m.txt : {};
    found.push({ backend: 'ipp', source: 'mdns', name: str(m.name) ?? uri, uri, makeAndModel: str(txt.ty), configured: isConfigured('ipp', uri) });
  }
  return { found, recommendation: str(v.recommendation) };
}

/** CSV import / dry-run answer (station: `{new, existing, preview…}` or `{inserted, updated, unchanged…}`). */
export function normalizeImport(v: unknown): ImportResult {
  const r = isObj(v) ? v : {};
  const skipped = r.skipped;
  const dups = r.duplicates;
  const preview = Array.isArray(r.preview) ? r.preview.filter(isObj).map((p) => ({
    code: str(p.code), first: str(p.first), last: str(p.last), company: str(p.company), category: str(p.category), exists: p.exists === true,
  })) : undefined;
  return {
    created: num(r.new ?? r.created ?? r.inserted),
    updated: num(r.existing ?? r.updated),
    unchanged: r.unchanged !== undefined ? num(r.unchanged) : undefined,
    skipped: Array.isArray(skipped) ? skipped.length : num(skipped),
    duplicates: Array.isArray(dups) ? dups.length : dups !== undefined ? num(dups) : undefined,
    errors: Array.isArray(r.errors) ? r.errors.map((e) => (isObj(e) ? str(e.error) ?? str(e.reason) ?? JSON.stringify(e) : String(e))) : Array.isArray(skipped) ? skipped.filter(isObj).map((s) => str(s.reason) ?? '').filter(Boolean) : undefined,
    warnings: Array.isArray(r.warnings) ? r.warnings.map(String) : undefined,
    preview,
  };
}

export function normalizeDriverOptions(v: unknown): DriverOption[] {
  const out: DriverOption[] = [];
  for (const x of listOf(v, 'options')) {
    if (!isObj(x)) continue;
    const key = str(x.key);
    if (!key) continue;
    const choices = Array.isArray(x.choices) ? x.choices.map(String) : [];
    out.push({ key, label: str(x.label) ?? key, choices, default: str(x.default) });
  }
  return out;
}

export function normalizeProfile(v: unknown): MediaProfile | null {
  if (!isObj(v)) return null;
  const id = str(pick(v, 'id'));
  if (!id) return null;
  let driverOptions: Record<string, string> = {};
  const d = pick(v, 'driverOptions');
  const dd = typeof d === 'string' ? (() => { try { return JSON.parse(d) as unknown; } catch { return {}; } })() : d;
  if (isObj(dd)) driverOptions = Object.fromEntries(Object.entries(dd).map(([k, x]) => [k, String(x)]));
  const orientation = str(pick(v, 'orientation')) === 'landscape' ? 'landscape' : 'portrait';
  return {
    id,
    name: str(pick(v, 'name')) ?? 'Profile',
    printerId: str(pick(v, 'printerId')) ?? null,
    pageSize: str(pick(v, 'pageSize')) ?? 'A4',
    customWmm: optNum(pick(v, 'customWMm') ?? pick(v, 'customWmm') ?? v.custom_w_mm),
    customHmm: optNum(pick(v, 'customHMm') ?? pick(v, 'customHmm') ?? v.custom_h_mm),
    mediaType: str(pick(v, 'mediaType')),
    inputSlot: str(pick(v, 'inputSlot')),
    darkness: str(pick(v, 'darkness')),
    resolution: str(pick(v, 'resolution')),
    driverOptions,
    offsetXmm: num(pick(v, 'offsetXMm') ?? pick(v, 'offsetXmm') ?? v.offset_x_mm),
    offsetYmm: num(pick(v, 'offsetYMm') ?? pick(v, 'offsetYmm') ?? v.offset_y_mm),
    scalePct: num(pick(v, 'scalePct'), 100) || 100,
    printableMarginMm: num(pick(v, 'printableMarginMm'), 4),
    bleedSafeMm: num(pick(v, 'bleedSafeMm'), 3),
    copies: Math.max(1, num(pick(v, 'copies'), 1)),
    orientation,
    collate: bool(pick(v, 'collate'), true),
    notes: str(pick(v, 'notes')),
    updatedAt: str(pick(v, 'updatedAt')),
  };
}

export const DEFAULT_CATEGORIES = ['Delegate', 'Speaker', 'VIP', 'Exhibitor', 'Media', 'Staff'];

export const DEFAULT_SETTINGS: StationSettings = {
  eventName: 'Orbit Event',
  eventDate: '',
  venue: '',
  defaultTemplate: 'a6-portrait',
  defaultProfileId: null,
  idleTimeoutS: 30,
  staffLockS: 120,
  reprintPolicy: 'pin',
  walkupEnabled: true,
  walkupCategories: ['Delegate'],
  categories: DEFAULT_CATEGORIES,
  editableFields: ['first', 'last', 'company'],
  printPath: 'station',
  dialogFallback: false,
  backText: '',
};

export function normalizeSettings(v: unknown): StationSettings {
  const o = isObj(v) ? v : {};
  const s: StationSettings = { ...DEFAULT_SETTINGS };
  for (const [k, x] of Object.entries(o)) {
    const camel = k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    (s as Record<string, unknown>)[camel] = x;
  }
  s.eventName = str(s.eventName) ?? DEFAULT_SETTINGS.eventName;
  s.eventDate = str(s.eventDate) ?? '';
  s.venue = str(s.venue) ?? '';
  s.idleTimeoutS = Math.max(10, num(s.idleTimeoutS, 30));
  s.staffLockS = Math.max(30, num(s.staffLockS, 120));
  s.reprintPolicy = (['pin', 'allow', 'deny'] as const).includes(s.reprintPolicy) ? s.reprintPolicy : 'pin';
  s.printPath = s.printPath === 'dialog' || s.printPath === 'usb-direct' ? s.printPath : 'station';
  if (o.kioskWalkup !== undefined && o.walkupEnabled === undefined) s.walkupEnabled = bool(o.kioskWalkup, true);
  s.walkupEnabled = bool(s.walkupEnabled, true);
  s.dialogFallback = bool(s.dialogFallback, false);
  s.categories = Array.isArray(s.categories) && s.categories.length ? s.categories.map(String) : DEFAULT_CATEGORIES;
  s.walkupCategories = Array.isArray(s.walkupCategories) ? s.walkupCategories.map(String) : ['Delegate'];
  s.editableFields = Array.isArray(s.editableFields)
    ? (s.editableFields.filter((f) => f === 'first' || f === 'last' || f === 'company') as StationSettings['editableFields'])
    : ['first', 'last', 'company'];
  s.defaultTemplate = str(s.defaultTemplate) ?? 'a6-portrait';
  return s;
}

export function emptyStats(): Stats {
  return { total: 0, checkedIn: 0, printed: 0, prints: 0, queue: 0, byCategory: {}, recentErrors: [] };
}

export function normalizeStats(v: unknown): Stats {
  if (!isObj(v)) return emptyStats();
  const byCategory: Stats['byCategory'] = {};
  const bc = pick(v, 'byCategory');
  if (isObj(bc)) {
    for (const [k, x] of Object.entries(bc)) {
      if (typeof x === 'number') byCategory[k] = { total: x, checkedIn: 0 };
      else if (isObj(x)) byCategory[k] = { total: num(x.total), checkedIn: num(pick(x, 'checkedIn')) };
    }
  } else if (Array.isArray(bc)) {
    for (const x of bc) if (isObj(x) && str(x.category)) byCategory[str(x.category)!] = { total: num(x.total), checkedIn: num(pick(x, 'checkedIn')) };
  }
  const errs = pick(v, 'recentErrors') ?? pick(v, 'lastErrors');
  const q = pick(v, 'queue');
  return {
    total: num(pick(v, 'total') ?? pick(v, 'attendees')),
    checkedIn: num(pick(v, 'checkedIn')),
    printed: num(pick(v, 'printed')),
    prints: num(pick(v, 'prints') ?? pick(v, 'printJobs') ?? (isObj(q) ? q.done : undefined)),
    queue: isObj(q) ? num(q.active ?? q.queued) : num(q ?? pick(v, 'queued')),
    failed: isObj(q) ? num(q.failed) : undefined,
    walkups: optNum(pick(v, 'walkups')) ?? undefined,
    byCategory,
    recentErrors: Array.isArray(errs)
      ? errs.filter(isObj).map((e) => ({ at: str(e.at) ?? str(pick(e, 'createdAt')) ?? '', message: str(e.message) ?? str(e.error) ?? 'Error', jobId: str(pick(e, 'jobId')) }))
      : [],
  };
}

export function normalizeState(v: unknown): StationState {
  const o = isObj(v) ? v : {};
  const station = isObj(o.station) ? o.station : {};
  const config = isObj(o.config) ? o.config : {};
  const ev = isObj(o.event) ? { eventName: o.event.name, eventDate: o.event.date, venue: o.event.venue } : {};
  const settings = normalizeSettings({
    ...(isObj(o.settings) ? o.settings : {}),
    ...Object.fromEntries(Object.entries(config).filter(([, x]) => x !== undefined && x !== null)),
    ...(config.kioskWalkup !== undefined ? { walkupEnabled: config.kioskWalkup } : {}),
    ...Object.fromEntries(Object.entries(ev).filter(([, x]) => x !== undefined && x !== null)),
  });
  const printers = listOf(o.printers).map(normalizePrinter).filter((p): p is Printer => !!p);
  const defId = str(o.defaultPrinterId);
  const printer = normalizePrinter(o.printer) ?? printers.find((p) => p.id === defId) ?? printers.find((p) => p.isDefault) ?? printers[0] ?? null;
  const templates = listOf(o.templates).filter(isObj).map((t) => ({ id: str(t.id) ?? '', name: str(t.name) ?? str(t.id) ?? '', builtin: bool(t.builtin, true) })).filter((t) => t.id);
  return {
    stationName: str(pick(o, 'stationName')) ?? str(station.name) ?? str(o.name),
    version: str(o.version) ?? str(station.version),
    settings,
    stats: normalizeStats(o.stats),
    printer,
    printers,
    // the station sends [{category, count}] (most used first); accept plain strings too
    categories: Array.isArray(o.categories)
      ? o.categories.map((c) => (isObj(c) ? str(c.category) : str(c))).filter((c): c is string => !!c)
      : undefined,
    templates: templates.length ? templates : undefined,
    serverTime: str(pick(o, 'serverTime')) ?? str(station.serverTime),
  };
}
