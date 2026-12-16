/**
 * Media profiles: paper size + paper type + tray + darkness + resolution + raw driver options + calibration
 * (offset / scale / margins). Mapped to CUPS `lp -o` options and to IPP `media-col`, and applied to the rendered
 * page bitmap (calibration) by the station before it is sent.
 */
import { createBitmap, type GrayBitmap, rotate90 } from '@orbit/badge-core';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { newId, nowIso, parseJson } from './util.ts';

export interface DriverOption {
  key: string;
  label: string;
  choices: string[];
  default: string | null;
}

export interface MediaProfile {
  id: string;
  name: string;
  printerId: string | null;
  /** Named size (A4, A5, A6, B5, Letter, Legal, 4x6, or a driver PageSize choice) or "Custom". */
  pageSize: string;
  customWmm: number | null;
  customHmm: number | null;
  mediaType: string | null;
  inputSlot: string | null;
  darkness: string | null;
  resolution: string | null;
  driverOptions: Record<string, string>;
  offsetXmm: number;
  offsetYmm: number;
  scalePct: number;
  printableMarginMm: number | null;
  bleedSafeMm: number | null;
  copies: number;
  orientation: 'portrait' | 'landscape';
  collate: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export const NAMED_PAGE_SIZES: Record<string, { width: number; height: number; media: string }> = {
  A4: { width: 210, height: 297, media: 'iso_a4_210x297mm' },
  A5: { width: 148, height: 210, media: 'iso_a5_148x210mm' },
  A6: { width: 105, height: 148, media: 'iso_a6_105x148mm' },
  B5: { width: 176, height: 250, media: 'iso_b5_176x250mm' },
  Letter: { width: 215.9, height: 279.4, media: 'na_letter_8.5x11in' },
  Legal: { width: 215.9, height: 355.6, media: 'na_legal_8.5x14in' },
  '4x6': { width: 101.6, height: 152.4, media: 'na_index-4x6_4x6in' },
};

export const SYNTHETIC_PAPER_GUIDANCE = [
  'Use only LASER-compatible synthetic (polyester-based) sheets — polypropylene / "inkjet" synthetic paper can melt in the fuser and damage the printer.',
  "Check the printer manual's maximum media weight and the paper maker's laser settings.",
  'Feed synthetic sheets one at a time through the manual feed slot.',
  'Start with the heaviest media type the driver offers (e.g. Thick / Label / Card).',
  'Run a 1-sheet test print before batching.',
];

const r2 = (n: number) => Math.round(n * 100) / 100;

function findNamed(name: string): { width: number; height: number; media: string } | undefined {
  const k = Object.keys(NAMED_PAGE_SIZES).find((n) => n.toLowerCase() === name.toLowerCase());
  return k ? NAMED_PAGE_SIZES[k] : undefined;
}

/** Physical page (mm) + PWG media name for a profile. */
export function profilePage(p: Pick<MediaProfile, 'pageSize' | 'customWmm' | 'customHmm'>): { width: number; height: number; media: string; custom: boolean } {
  if (p.pageSize.toLowerCase() === 'custom' || p.pageSize.toLowerCase().startsWith('custom.')) {
    let w = p.customWmm;
    let h = p.customHmm;
    const m = /^custom\.(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm$/i.exec(p.pageSize);
    if (m) {
      w = Number(m[1]);
      h = Number(m[2]);
    }
    if (!w || !h) throw new HttpError(400, 'custom page size needs customWmm and customHmm');
    return { width: w, height: h, media: `custom_${r2(w)}x${r2(h)}mm`, custom: true };
  }
  const named = findNamed(p.pageSize);
  if (named) return { ...named, custom: false };
  throw new HttpError(400, `unknown page size ${p.pageSize} (use ${Object.keys(NAMED_PAGE_SIZES).join(', ')} or Custom)`);
}

/** CUPS PageSize value: the driver's own choice name when it matches, else Custom.WxHmm. */
export function cupsPageSize(p: MediaProfile, driver: DriverOption[] = []): string {
  const page = profilePage(p);
  const ps = driver.find((o) => o.key === 'PageSize');
  if (!page.custom) {
    const choice = ps?.choices.find((c) => c.toLowerCase() === p.pageSize.toLowerCase());
    if (choice) return choice;
    if (!ps) return p.pageSize;
  }
  return `Custom.${r2(page.width)}x${r2(page.height)}mm`;
}

const DARKNESS_RE = /(darkness|density|tonerdark|printdensity|toner_?density)/i;

/** All `-o key=value` options for `lp`, validated against the driver's option list when known. */
export function cupsOptions(p: MediaProfile, driver: DriverOption[] = []): Record<string, string> {
  const out: Record<string, string> = {
    // our bitmap is already at exact media size: never let the driver scale it
    'fit-to-page': 'false',
    scaling: '100',
    'print-scaling': 'none',
  };
  out.PageSize = cupsPageSize(p, driver);
  if (p.mediaType) out.MediaType = p.mediaType;
  if (p.inputSlot) out.InputSlot = p.inputSlot;
  if (p.resolution) out.Resolution = p.resolution;
  if (p.darkness) {
    const key = driver.find((o) => DARKNESS_RE.test(o.key))?.key ?? 'TonerDarkness';
    out[key] = p.darkness;
  }
  if (p.collate) out.collate = 'true';
  for (const [k, v] of Object.entries(p.driverOptions)) out[k] = v;
  return out;
}

/** Problems with a profile's driver settings against a printer's live option list. */
export function validateDriverOptions(p: MediaProfile, driver: DriverOption[]): string[] {
  if (driver.length === 0) return [];
  const errors: string[] = [];
  const byKey = new Map(driver.map((o) => [o.key, o]));
  const check = (key: string, value: string) => {
    const o = byKey.get(key);
    if (!o) {
      errors.push(`${key}: the driver has no such option`);
      return;
    }
    if (key === 'PageSize' && /^Custom\./i.test(value) && o.choices.some((c) => /^Custom\./i.test(c))) return;
    if (!o.choices.includes(value)) errors.push(`${key}=${value}: not one of ${o.choices.join(', ')}`);
  };
  if (p.mediaType) check('MediaType', p.mediaType);
  if (p.inputSlot) check('InputSlot', p.inputSlot);
  if (p.resolution) check('Resolution', p.resolution);
  if (p.darkness) {
    const key = driver.find((o) => DARKNESS_RE.test(o.key))?.key;
    if (key) check(key, p.darkness);
    else errors.push('darkness: the driver has no toner darkness/density option');
  }
  for (const [k, v] of Object.entries(p.driverOptions)) check(k, v);
  return errors;
}

/** IPP media-type keyword for a driver-style media type name. */
export function ippMediaType(t: string | null): string | undefined {
  if (!t) return undefined;
  const k = t.toLowerCase().replace(/\s+/g, '');
  const map: Record<string, string> = {
    plain: 'stationery',
    thick: 'stationery-heavyweight',
    heavy: 'stationery-heavyweight',
    thin: 'stationery-lightweight',
    card: 'cardstock',
    cardstock: 'cardstock',
    label: 'labels',
    labels: 'labels',
    transparency: 'transparency',
    envelope: 'envelope',
    synthetic: 'stationery-heavyweight',
  };
  return map[k] ?? t;
}

export function ippMediaSource(s: string | null): string | undefined {
  if (!s) return undefined;
  const k = s.toLowerCase().replace(/[\s_]+/g, '');
  if (k === 'auto' || k === 'automatic') return 'auto';
  if (k.startsWith('manual') || k === 'mpf' || k === 'bypass') return 'manual';
  const m = /^tray(\d+)$/.exec(k);
  if (m) return `tray-${m[1]}`;
  return s;
}

/**
 * Area-sampling taps for one axis when shrinking by `s` (< 1) about `c` with integer offset `off`:
 * destination pixel d covers source interval [(d - off - c)/s + c, (d + 1 - off - c)/s + c).
 */
function areaTaps(n: number, off: number, c: number, s: number, srcLen: number) {
  const inv = 1 / s;
  const taps = Math.ceil(inv) + 2;
  const start = new Int32Array(n);
  const count = new Int32Array(n);
  const weight = new Float32Array(n * taps);
  for (let d = 0; d < n; d++) {
    const u0 = (d - off - c) * inv + c;
    const u1 = (d + 1 - off - c) * inv + c;
    const a = Math.max(0, Math.floor(u0));
    const b = Math.min(srcLen, Math.ceil(u1));
    start[d] = a;
    let k = 0;
    for (let i = a; i < b && k < taps; i++, k++) {
      const w = Math.max(0, Math.min(i + 1, u1) - Math.max(i, u0)) / (u1 - u0);
      weight[d * taps + k] = w;
    }
    count[d] = k;
  }
  return { start, count, weight, taps };
}

/**
 * Apply calibration and the profile's page size to a rendered template page:
 * the page is placed at the top-left of the profile's media, scaled by `scalePct` about the template page centre
 * and shifted by (`offsetXmm`, `offsetYmm`). Landscape profiles rotate the result 90° clockwise.
 */
export function applyCalibration(
  page: GrayBitmap,
  dpi: number,
  cal: { offsetXmm?: number; offsetYmm?: number; scalePct?: number; mediaMm?: { width: number; height: number }; orientation?: 'portrait' | 'landscape' },
): GrayBitmap {
  const px = (mm: number) => Math.round((mm * dpi) / 25.4);
  const outW = cal.mediaMm ? px(cal.mediaMm.width) : page.width;
  const outH = cal.mediaMm ? px(cal.mediaMm.height) : page.height;
  const ox = px(cal.offsetXmm ?? 0);
  const oy = px(cal.offsetYmm ?? 0);
  const s = (cal.scalePct ?? 100) / 100;
  let out: GrayBitmap;
  if (Math.abs(s - 1) < 1e-6 && ox === 0 && oy === 0 && outW === page.width && outH === page.height) {
    out = page;
  } else {
    out = createBitmap(outW, outH);
    const src = page.data;
    const dst = out.data;
    if (Math.abs(s - 1) < 1e-6) {
      // pure integer translation: row copies
      for (let y = 0; y < outH; y++) {
        const sy = y - oy;
        if (sy < 0 || sy >= page.height) continue;
        const x0 = Math.max(0, ox);
        const x1 = Math.min(outW, page.width + ox);
        if (x1 <= x0) continue;
        dst.set(src.subarray(sy * page.width + (x0 - ox), sy * page.width + (x1 - ox)), y * outW + x0);
      }
    } else if (s < 1) {
      // shrinking: exact area averaging (fractional coverage) so 1-dot lines and QR modules stay dark
      const cx = page.width / 2;
      const cy = page.height / 2;
      const xt = areaTaps(outW, ox, cx, s, page.width);
      const yt = areaTaps(outH, oy, cy, s, page.height);
      for (let y = 0; y < outH; y++) {
        const yn = yt.count[y]!;
        if (yn === 0) continue;
        const y0 = yt.start[y]!;
        const yw = y * yt.taps;
        const drow = y * outW;
        for (let x = 0; x < outW; x++) {
          const xn = xt.count[x]!;
          if (xn === 0) continue;
          const x0 = xt.start[x]!;
          const xw = x * xt.taps;
          let sum = 0;
          let wsum = 0;
          for (let j = 0; j < yn; j++) {
            const row = (y0 + j) * page.width + x0;
            const wy = yt.weight[yw + j]!;
            for (let i = 0; i < xn; i++) {
              const w = wy * xt.weight[xw + i]!;
              sum += src[row + i]! * w;
              wsum += w;
            }
          }
          // the part of the destination pixel outside the source page is white paper
          const v = sum + 255 * Math.max(0, 1 - wsum);
          dst[drow + x] = v >= 255 ? 255 : Math.round(v);
        }
      }
    } else {
      const cx = page.width / 2;
      const cy = page.height / 2;
      const inv = 1 / s;
      for (let y = 0; y < outH; y++) {
        const sy = Math.floor((y + 0.5 - oy - cy) * inv + cy);
        if (sy < 0 || sy >= page.height) continue;
        const row = sy * page.width;
        const drow = y * outW;
        for (let x = 0; x < outW; x++) {
          const sx = Math.floor((x + 0.5 - ox - cx) * inv + cx);
          if (sx >= 0 && sx < page.width) dst[drow + x] = src[row + sx]!;
        }
      }
    }
  }
  if (cal.orientation === 'landscape' && out.width > out.height) out = rotate90(out);
  return out;
}

// ------------------------------------------------------------------------------------------
// Repository

interface Row {
  id: string;
  name: string;
  printer_id: string | null;
  page_size: string;
  custom_w_mm: number | null;
  custom_h_mm: number | null;
  media_type: string | null;
  input_slot: string | null;
  darkness: string | null;
  resolution: string | null;
  driver_options: string | null;
  offset_x_mm: number;
  offset_y_mm: number;
  scale_pct: number;
  printable_margin_mm: number | null;
  bleed_safe_mm: number | null;
  copies: number;
  orientation: string;
  collate_copies: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function fromRow(r: Row): MediaProfile {
  return {
    id: r.id,
    name: r.name,
    printerId: r.printer_id,
    pageSize: r.page_size,
    customWmm: r.custom_w_mm,
    customHmm: r.custom_h_mm,
    mediaType: r.media_type,
    inputSlot: r.input_slot,
    darkness: r.darkness,
    resolution: r.resolution,
    driverOptions: parseJson<Record<string, string>>(r.driver_options, {}),
    offsetXmm: Number(r.offset_x_mm),
    offsetYmm: Number(r.offset_y_mm),
    scalePct: Number(r.scale_pct),
    printableMarginMm: r.printable_margin_mm,
    bleedSafeMm: r.bleed_safe_mm,
    copies: Number(r.copies),
    orientation: r.orientation === 'landscape' ? 'landscape' : 'portrait',
    collate: !!r.collate_copies,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

type ProfileInput = Partial<Omit<MediaProfile, 'id' | 'createdAt' | 'updatedAt'>>;

const optStr = (v: unknown, key: string, max = 100): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `${key} must be a string`);
  return String(v).trim().slice(0, max) || null;
};
const num = (v: unknown, key: string, min: number, max: number, dflt: number | null): number | null => {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${key} must be a number between ${min} and ${max}`);
  return n;
};

/** Validate a (partial) profile body merged over `base`. */
export function normaliseProfile(input: Record<string, unknown>, base?: MediaProfile): Omit<MediaProfile, 'id' | 'createdAt' | 'updatedAt'> {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(input, k);
  const pick = <T>(k: keyof ProfileInput, f: (v: unknown) => T, dflt: T): T => (has(k) ? f(input[k]) : base ? (base[k as keyof MediaProfile] as T) : dflt);
  const name = pick('name', (v) => optStr(v, 'name', 80), null);
  if (!name) throw new HttpError(400, 'name is required');
  const driverOptions = pick(
    'driverOptions',
    (v) => {
      if (v === null || v === undefined) return {};
      if (typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'driverOptions must be an object of key → value');
      const o: Record<string, string> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (!/^[A-Za-z0-9_.-]{1,64}$/.test(k)) throw new HttpError(400, `driverOptions: invalid key ${k}`);
        const s = String(val);
        if (!/^[^\s'"`;|&$<>\\]{1,100}$/.test(s)) throw new HttpError(400, `driverOptions: invalid value for ${k}`);
        o[k] = s;
      }
      return o;
    },
    {} as Record<string, string>,
  );
  const out = {
    name,
    printerId: pick('printerId', (v) => optStr(v, 'printerId', 64), null),
    pageSize: pick('pageSize', (v) => optStr(v, 'pageSize', 40) ?? 'A6', 'A6'),
    customWmm: pick('customWmm', (v) => num(v, 'customWmm', 20, 1000, null), null),
    customHmm: pick('customHmm', (v) => num(v, 'customHmm', 20, 1000, null), null),
    mediaType: pick('mediaType', (v) => optStr(v, 'mediaType'), null),
    inputSlot: pick('inputSlot', (v) => optStr(v, 'inputSlot'), null),
    darkness: pick('darkness', (v) => optStr(v, 'darkness'), null),
    resolution: pick('resolution', (v) => optStr(v, 'resolution'), null),
    driverOptions,
    offsetXmm: pick('offsetXmm', (v) => num(v, 'offsetXmm', -50, 50, 0)!, 0),
    offsetYmm: pick('offsetYmm', (v) => num(v, 'offsetYmm', -50, 50, 0)!, 0),
    scalePct: pick('scalePct', (v) => num(v, 'scalePct', 50, 150, 100)!, 100),
    printableMarginMm: pick('printableMarginMm', (v) => num(v, 'printableMarginMm', 0, 30, null), null),
    bleedSafeMm: pick('bleedSafeMm', (v) => num(v, 'bleedSafeMm', 0, 30, null), null),
    copies: pick('copies', (v) => Math.round(num(v, 'copies', 1, 99, 1)!), 1),
    orientation: pick('orientation', (v) => (v === 'landscape' ? 'landscape' : 'portrait') as 'portrait' | 'landscape', 'portrait' as const),
    collate: pick('collate', (v) => v !== false, true),
    notes: pick('notes', (v) => optStr(v, 'notes', 2000), null),
  };
  for (const k of ['mediaType', 'inputSlot', 'darkness', 'resolution'] as const) {
    const v = out[k];
    if (v && !/^[^\s'"`;|&$<>\\]{1,100}$/.test(v)) throw new HttpError(400, `${k}: invalid value`);
  }
  profilePage(out as MediaProfile); // validates size
  return out;
}

export const PROFILE_EXPORT_FORMAT = 'orbit-media-profile';

export class MediaProfiles {
  private db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  list(): MediaProfile[] {
    return this.db.all<Row>('SELECT * FROM media_profiles ORDER BY name').map(fromRow);
  }

  get(id: string): MediaProfile | undefined {
    const r = this.db.get<Row>('SELECT * FROM media_profiles WHERE id = ?', id);
    return r ? fromRow(r) : undefined;
  }

  require(id: string): MediaProfile {
    const p = this.get(id);
    if (!p) throw new HttpError(404, 'media profile not found');
    return p;
  }

  findByName(name: string): MediaProfile | undefined {
    const r = this.db.get<Row>('SELECT * FROM media_profiles WHERE lower(name) = lower(?)', name);
    return r ? fromRow(r) : undefined;
  }

  private write(id: string, p: Omit<MediaProfile, 'id' | 'createdAt' | 'updatedAt'>, createdAt: string): MediaProfile {
    const now = nowIso();
    this.db.run(
      `INSERT INTO media_profiles(id, name, printer_id, page_size, custom_w_mm, custom_h_mm, media_type, input_slot, darkness, resolution,
         driver_options, offset_x_mm, offset_y_mm, scale_pct, printable_margin_mm, bleed_safe_mm, copies, orientation, collate_copies, notes, created_at, updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, printer_id=excluded.printer_id, page_size=excluded.page_size,
         custom_w_mm=excluded.custom_w_mm, custom_h_mm=excluded.custom_h_mm, media_type=excluded.media_type, input_slot=excluded.input_slot,
         darkness=excluded.darkness, resolution=excluded.resolution, driver_options=excluded.driver_options, offset_x_mm=excluded.offset_x_mm,
         offset_y_mm=excluded.offset_y_mm, scale_pct=excluded.scale_pct, printable_margin_mm=excluded.printable_margin_mm,
         bleed_safe_mm=excluded.bleed_safe_mm, copies=excluded.copies, orientation=excluded.orientation, collate_copies=excluded.collate_copies,
         notes=excluded.notes, updated_at=excluded.updated_at`,
      id,
      p.name,
      p.printerId,
      p.pageSize,
      p.customWmm,
      p.customHmm,
      p.mediaType,
      p.inputSlot,
      p.darkness,
      p.resolution,
      JSON.stringify(p.driverOptions),
      p.offsetXmm,
      p.offsetYmm,
      p.scalePct,
      p.printableMarginMm,
      p.bleedSafeMm,
      p.copies,
      p.orientation,
      p.collate ? 1 : 0,
      p.notes,
      createdAt,
      now,
    );
    return this.get(id)!;
  }

  create(input: Record<string, unknown>): MediaProfile {
    return this.write(newId(), normaliseProfile(input), nowIso());
  }

  update(id: string, input: Record<string, unknown>): MediaProfile {
    const cur = this.require(id);
    return this.write(id, normaliseProfile(input, cur), cur.createdAt);
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM media_profiles WHERE id = ?', id).changes > 0;
  }

  export(id: string): Record<string, unknown> {
    const p = this.require(id);
    const { id: _id, printerId: _pid, createdAt: _c, updatedAt: _u, ...rest } = p;
    return { format: PROFILE_EXPORT_FORMAT, version: 1, exportedAt: nowIso(), profile: rest };
  }

  /** Import one or many exported profiles (or plain profile objects). Same name → updated in place. */
  import(body: unknown): { created: MediaProfile[]; updated: MediaProfile[] } {
    const items: unknown[] = Array.isArray(body)
      ? body
      : body && typeof body === 'object' && Array.isArray((body as { profiles?: unknown[] }).profiles)
        ? (body as { profiles: unknown[] }).profiles
        : [body];
    const created: MediaProfile[] = [];
    const updated: MediaProfile[] = [];
    this.db.tx(() => {
      for (const it of items) {
        if (!it || typeof it !== 'object') throw new HttpError(400, 'profile must be an object');
        const o = it as Record<string, unknown>;
        if (o.format !== undefined && o.format !== PROFILE_EXPORT_FORMAT) throw new HttpError(400, `unsupported format ${String(o.format)}`);
        const prof = { ...((o.profile ?? o) as Record<string, unknown>) };
        delete prof.id;
        delete prof.createdAt;
        delete prof.updatedAt;
        delete prof.printerId; // printer ids are local to a station
        const name = typeof prof.name === 'string' ? prof.name : '';
        const existing = name ? this.findByName(name) : undefined;
        if (existing) updated.push(this.update(existing.id, prof));
        else created.push(this.create(prof));
      }
    });
    return { created, updated };
  }
}
