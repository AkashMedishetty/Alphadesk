/** Typed station settings stored as JSON values in the `settings` table. */
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { clampInt, parseJson } from './util.ts';

export interface StationSettings {
  stationName: string;
  eventName: string;
  eventDate: string;
  venue: string;
  backText: string;
  defaultTemplate: string;
  defaultProfileId: string | null;
  /** Render resolution for station-side printing (IPP picks the closest the printer supports). */
  renderDpi: number;
  /** Queue a badge automatically when an attendee checks in at the kiosk. */
  autoPrintOnCheckin: boolean;
  /** Allow walk-up registration from the (non-staff) kiosk. */
  kioskWalkup: boolean;
  /** Prefix for walk-up attendee codes. */
  walkupPrefix: string;
  /** Optional logo, PNG as base64 (converted to grayscale when rendering). */
  logoPng: string | null;
  webhookUrl: string;
  webhookSecret: string;
  sourceUrl: string;
  sourceToken: string;
  pullIntervalS: number;
  printRequestsPull: boolean;
  corsOrigins: string[];
}

export const DEFAULT_SETTINGS: StationSettings = {
  stationName: 'Badge Station',
  eventName: '',
  eventDate: '',
  venue: '',
  backText: '',
  defaultTemplate: 'a6-portrait',
  defaultProfileId: null,
  renderDpi: 300,
  autoPrintOnCheckin: false,
  kioskWalkup: true,
  walkupPrefix: 'W',
  logoPng: null,
  webhookUrl: '',
  webhookSecret: '',
  sourceUrl: '',
  sourceToken: '',
  pullIntervalS: 30,
  printRequestsPull: false,
  corsOrigins: [],
};

const SECRET_KEYS = new Set<keyof StationSettings>(['webhookSecret', 'sourceToken']);
const PUBLIC_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof StationSettings)[];

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Validate and normalise one setting value. Throws HttpError(400) on bad input. */
export function normaliseSetting<K extends keyof StationSettings>(key: K, value: unknown): StationSettings[K] {
  const bad = (msg: string): never => {
    throw new HttpError(400, `${key}: ${msg}`);
  };
  const d = DEFAULT_SETTINGS[key];
  if (key === 'defaultProfileId' || key === 'logoPng') {
    if (value === null || value === '' || value === undefined) return null as StationSettings[K];
    if (typeof value !== 'string') bad('must be a string or null');
    if (key === 'logoPng' && (value as string).length > 2_000_000) bad('logo too large (max ~1.5 MB)');
    return value as StationSettings[K];
  }
  if (key === 'corsOrigins') {
    if (!Array.isArray(value)) bad('must be an array of origins');
    const out = (value as unknown[]).map((v) => String(v).trim().replace(/\/+$/, '')).filter(Boolean);
    for (const o of out) if (o !== '*' && !isHttpUrl(o)) bad(`invalid origin ${o}`);
    return out.slice(0, 32) as StationSettings[K];
  }
  if (typeof d === 'boolean') {
    if (typeof value !== 'boolean') bad('must be true or false');
    return value as StationSettings[K];
  }
  if (typeof d === 'number') {
    if (key === 'renderDpi') {
      const n = clampInt(value, 150, 1200, NaN);
      if (!Number.isFinite(n)) bad('must be a number 150-1200');
      return n as StationSettings[K];
    }
    const n = clampInt(value, 5, 86_400, NaN);
    if (!Number.isFinite(n)) bad('must be a number of seconds (5-86400)');
    return n as StationSettings[K];
  }
  if (typeof value !== 'string') bad('must be a string');
  const s = (value as string).trim();
  if ((key === 'webhookUrl' || key === 'sourceUrl') && s && !isHttpUrl(s)) bad('must be an http(s) URL');
  if (key === 'walkupPrefix' && !/^[A-Z0-9-]{0,6}$/i.test(s)) bad('1-6 letters/digits');
  return (key === 'backText' ? s.slice(0, 2000) : s.slice(0, 500)) as StationSettings[K];
}

export class Settings {
  private cache = new Map<string, unknown>();
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Raw key/value (also used for internal keys: pinHash, hub link, sync cursors, template overrides). */
  getRaw<T>(key: string, fallback: T): T {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const row = this.db.get<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', key);
    const v = row ? parseJson<T>(row.value, fallback) : fallback;
    if (row) this.cache.set(key, v);
    return v;
  }

  setRaw(key: string, value: unknown): void {
    if (value === undefined) {
      this.db.run('DELETE FROM settings WHERE key = ?', key);
      this.cache.delete(key);
      return;
    }
    this.db.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
    this.cache.set(key, value);
  }

  deleteRaw(key: string): void {
    this.setRaw(key, undefined);
  }

  keysWithPrefix(prefix: string): string[] {
    return this.db.all<{ key: string }>('SELECT key FROM settings WHERE key LIKE ? ORDER BY key', prefix.replace(/[%_]/g, '') + '%').map((r) => r.key);
  }

  get<K extends keyof StationSettings>(key: K): StationSettings[K] {
    return this.getRaw(`s.${key}`, DEFAULT_SETTINGS[key]);
  }

  set<K extends keyof StationSettings>(key: K, value: StationSettings[K]): void {
    this.setRaw(`s.${key}`, value);
  }

  all(): StationSettings {
    const out = {} as Record<string, unknown>;
    for (const k of PUBLIC_KEYS) out[k] = this.get(k);
    return out as unknown as StationSettings;
  }

  /** Settings safe to send to staff clients: secrets are replaced with a "set" flag. */
  publicView(): Record<string, unknown> {
    const s = this.all() as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) {
      if (SECRET_KEYS.has(k as keyof StationSettings)) out[`${k}Set`] = !!v;
      else if (k === 'logoPng') out.hasLogo = !!v;
      else out[k] = v;
    }
    return out;
  }

  /** Validate + apply a partial update. Unknown keys → 400. */
  update(patch: Record<string, unknown>): string[] {
    const changed: string[] = [];
    const entries: [keyof StationSettings, unknown][] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (!PUBLIC_KEYS.includes(k as keyof StationSettings)) throw new HttpError(400, `unknown setting: ${k}`);
      entries.push([k as keyof StationSettings, normaliseSetting(k as keyof StationSettings, v)]);
    }
    this.db.tx(() => {
      for (const [k, v] of entries) {
        this.set(k, v as never);
        changed.push(k);
      }
    });
    return changed;
  }
}
