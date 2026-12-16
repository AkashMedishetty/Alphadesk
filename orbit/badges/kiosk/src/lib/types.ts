/**
 * Kiosk-side domain types. These mirror the station data model in badges/SPEC.md; the API client
 * (api.ts) normalises whatever the station returns (camelCase or the DB's snake_case) into these.
 */

export interface Attendee {
  id: string;
  code: string;
  first: string;
  last: string;
  company?: string;
  title?: string;
  category?: string;
  email?: string;
  phone?: string;
  extra?: Record<string, string | number | boolean | null>;
  checkedInAt?: string | null;
  printedCount: number;
  lastPrintedAt?: string | null;
  source?: string;
  updatedAt?: string;
  /** Kiosk-only: created/changed offline and not yet confirmed by the station. */
  pending?: boolean;
}

export type JobState = 'queued' | 'rendering' | 'sending' | 'printing' | 'done' | 'failed' | 'held' | 'canceled';

export interface PrintJob {
  id: string;
  attendeeId?: string;
  attendeeName?: string;
  template?: string;
  state: JobState;
  printer?: string;
  error?: string | null;
  attempts?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type PrinterBackend = 'cups' | 'ipp' | 'virtual';

export interface DriverOption {
  key: string;
  label: string;
  choices: string[];
  default?: string;
}

export interface Printer {
  id: string;
  name: string;
  backend: PrinterBackend;
  queue?: string;
  uri?: string;
  deviceId?: string;
  isDefault?: boolean;
  state: 'idle' | 'processing' | 'stopped' | 'offline' | 'unknown';
  summary?: string;
  tonerPercent?: number | null;
  tonerLow?: boolean;
  mediaEmpty?: boolean;
  mediaJam?: boolean;
  doorOpen?: boolean;
  acceptingJobs?: boolean;
  makeAndModel?: string;
  formats?: string[];
  resolutions?: number[];
  marginsMm?: number;
}

export interface DiscoveredPrinter {
  backend: PrinterBackend;
  name: string;
  queue?: string;
  uri?: string;
  deviceUri?: string;
  deviceId?: string;
  makeAndModel?: string;
  source: 'cups' | 'usb' | 'mdns' | 'manual';
  configured?: boolean;
}

export interface MediaProfile {
  id: string;
  name: string;
  printerId?: string | null;
  pageSize: string; // 'A4' | 'A6' | ... | 'Custom'
  customWmm?: number | null;
  customHmm?: number | null;
  mediaType?: string;
  inputSlot?: string;
  darkness?: string;
  resolution?: string;
  driverOptions: Record<string, string>;
  offsetXmm: number;
  offsetYmm: number;
  scalePct: number;
  printableMarginMm: number;
  bleedSafeMm: number;
  copies: number;
  orientation: 'portrait' | 'landscape';
  collate?: boolean;
  notes?: string;
  updatedAt?: string;
}

export type ReprintPolicy = 'pin' | 'allow' | 'deny';
export type PrintPath = 'station' | 'dialog';

export interface StationSettings {
  eventName: string;
  eventDate: string;
  venue: string;
  defaultTemplate: string;
  defaultProfileId?: string | null;
  idleTimeoutS: number;
  staffLockS: number;
  reprintPolicy: ReprintPolicy;
  walkupEnabled: boolean;
  walkupCategories: string[];
  categories: string[];
  /** Fields an attendee may correct at the kiosk (staff-approved). */
  editableFields: Array<'first' | 'last' | 'company'>;
  printPath: PrintPath;
  /** When the station is unreachable, fall back to the Android print dialog instead of queueing. */
  dialogFallback: boolean;
  backText?: string;
  [k: string]: unknown;
}

export interface Stats {
  total: number;
  checkedIn: number;
  printed: number;
  prints: number;
  queue: number;
  byCategory: Record<string, { total: number; checkedIn: number }>;
  recentErrors: Array<{ at: string; message: string; jobId?: string }>;
}

export interface StationState {
  stationName?: string;
  version?: string;
  settings: StationSettings;
  stats: Stats;
  printer: Printer | null;
  serverTime?: string;
}

/** Template-designer options layered on top of a built-in template (see design.ts). */
export interface DesignOptions {
  baseId: string;
  hidden: string[];
  fieldMap: Record<string, string>;
  fontScale: number;
  categoryLabels: Record<string, string>;
  /** Categories printed as an outlined band (black text) instead of the solid black band. */
  outlined: string[];
  backText: string;
  /** Grayscale PNG data URL, or null. */
  logo: string | null;
}

export interface SavedTemplate {
  id: string;
  design: DesignOptions;
  /** The fully built BadgeTemplate JSON (core format), so the station can render without the kiosk. */
  template: unknown;
  updatedAt?: string;
}

export type StationEvent =
  | { type: 'job'; job: PrintJob }
  | { type: 'printer'; printer: Printer }
  | { type: 'stats'; stats: Stats }
  | { type: 'attendee'; attendee: Attendee }
  | { type: 'settings'; settings: StationSettings };

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors?: string[];
}
