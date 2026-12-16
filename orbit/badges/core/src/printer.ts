/**
 * Printer capability helpers: choose a raster format/resolution, parse status / toner / media.
 * Works on decoded Get-Printer-Attributes responses. Isomorphic.
 */
import {
  type IppAttribute,
  type IppCollection,
  type IppMessage,
  type IppResolution,
  type IppValue,
  attr,
  attrValues,
  memberValue,
} from './ipp.ts';

export type RasterFormat = 'image/pwg-raster' | 'image/urf';

export interface FormatChoice {
  format: RasterFormat;
  dpi: number;
  /** Why this was chosen (for logs / the staff UI). */
  reason: string;
}

export interface ChooseFormatOptions {
  /** Preferred resolution; default 300 (fast + plenty for badges). */
  preferDpi?: number;
  /** Force a format if supported. */
  prefer?: RasterFormat;
}

/** Attributes as a plain list (from any group) — accepts a message or an attribute array. */
function toAttrs(src: IppMessage | IppAttribute[]): IppAttribute[] {
  if (Array.isArray(src)) return src;
  const out: IppAttribute[] = [];
  for (const g of src.groups) if (g.tag === 'printer' || g.tag === 'job' || g.tag === 'operation') out.push(...g.attributes);
  return out;
}

function values(attrs: IppAttribute[], name: string): IppValue[] {
  return attrs.find((a) => a.name === name)?.values ?? [];
}

function strings(attrs: IppAttribute[], name: string): string[] {
  return values(attrs, name)
    .map((v) => (typeof v === 'string' ? v : v && typeof v === 'object' && 'kind' in v && v.kind === 'lang' ? v.value : null))
    .filter((v): v is string => v !== null);
}

function numbers(attrs: IppAttribute[], name: string): number[] {
  return values(attrs, name).filter((v): v is number => typeof v === 'number');
}

/** Parse urf-supported keywords: RS300-600 → [300, 600]; W8 → gray. */
export function parseUrfSupported(keywords: string[]): { resolutions: number[]; gray8: boolean; rgb24: boolean; duplex: boolean; qualities: number[] } {
  let resolutions: number[] = [];
  let gray8 = false;
  let rgb24 = false;
  let duplex = false;
  let qualities: number[] = [];
  for (const raw of keywords) {
    const k = raw.trim().toUpperCase();
    if (k.startsWith('RS')) resolutions = k.slice(2).split('-').map(Number).filter((n) => n > 0);
    else if (k === 'W8') gray8 = true;
    else if (k === 'SRGB24') rgb24 = true;
    else if (k.startsWith('DM')) duplex = true;
    else if (k.startsWith('PQ')) qualities = k.slice(2).split('-').map(Number).filter((n) => n > 0);
  }
  return { resolutions, gray8, rgb24, duplex, qualities };
}

function pwgResolutions(attrs: IppAttribute[]): number[] {
  const out: number[] = [];
  for (const v of values(attrs, 'pwg-raster-document-resolution-supported')) {
    if (v && typeof v === 'object' && 'kind' in v && v.kind === 'resolution') {
      const r = v as IppResolution;
      const dpi = r.units === 4 ? Math.round(r.x * 2.54) : r.x;
      if (r.x === r.y) out.push(dpi);
    }
  }
  return out;
}

function pickDpi(list: number[], prefer: number): number | null {
  if (list.length === 0) return null;
  if (list.includes(prefer)) return prefer;
  // smallest resolution ≥ preferred, else the largest available
  const above = list.filter((d) => d >= prefer).sort((a, b) => a - b);
  if (above.length) return above[0]!;
  return [...list].sort((a, b) => b - a)[0]!;
}

/**
 * Choose the raster format and resolution for a printer.
 * Preference: PWG Raster (Mopria) at the preferred dpi → URF (AirPrint) at the preferred dpi →
 * PWG at the closest workable dpi → URF at the closest workable dpi. Throws if neither is supported.
 */
export function chooseFormat(src: IppMessage | IppAttribute[], o: ChooseFormatOptions = {}): FormatChoice {
  const attrs = toAttrs(src);
  const prefer = o.preferDpi ?? 300;
  const formats = strings(attrs, 'document-format-supported').map((s) => s.toLowerCase());
  const urfKw = strings(attrs, 'urf-supported');
  const urf = parseUrfSupported(urfKw);
  const pwgOk = formats.includes('image/pwg-raster');
  const urfOk = formats.includes('image/urf') && (urf.gray8 || urf.rgb24 || urfKw.length === 0);
  let pwgDpis = pwgOk ? pwgResolutions(attrs) : [];
  if (pwgOk && pwgDpis.length === 0) pwgDpis = [300]; // attribute missing: assume the IPP Everywhere minimum
  let urfDpis = urfOk ? urf.resolutions : [];
  if (urfOk && urfDpis.length === 0) urfDpis = [300];

  const cands: FormatChoice[] = [];
  if (o.prefer === 'image/urf' && urfOk) {
    const d = pickDpi(urfDpis, prefer)!;
    return { format: 'image/urf', dpi: d, reason: 'URF requested' };
  }
  if (o.prefer === 'image/pwg-raster' && pwgOk) {
    const d = pickDpi(pwgDpis, prefer)!;
    return { format: 'image/pwg-raster', dpi: d, reason: 'PWG requested' };
  }
  if (pwgOk && pwgDpis.includes(prefer)) cands.push({ format: 'image/pwg-raster', dpi: prefer, reason: `PWG Raster at ${prefer} dpi` });
  if (urfOk && urfDpis.includes(prefer)) cands.push({ format: 'image/urf', dpi: prefer, reason: `Apple Raster at ${prefer} dpi (no PWG at ${prefer})` });
  if (pwgOk) {
    const d = pickDpi(pwgDpis, prefer)!;
    cands.push({ format: 'image/pwg-raster', dpi: d, reason: `PWG Raster at ${d} dpi (closest to ${prefer})` });
  }
  if (urfOk) {
    const d = pickDpi(urfDpis, prefer)!;
    cands.push({ format: 'image/urf', dpi: d, reason: `Apple Raster at ${d} dpi` });
  }
  if (!cands.length) {
    throw new Error(
      `printer supports neither image/pwg-raster nor image/urf (document-format-supported: ${formats.join(', ') || 'none'})`,
    );
  }
  return cands[0]!;
}

// ---------------------------------------------------------------------------------------------
// Status

export type PrinterState = 'idle' | 'processing' | 'stopped' | 'unknown';

export interface Marker {
  name: string;
  type: string;
  color: string;
  /** 0-100, or -1 unknown, -2 unknown-but-ok, -3 "some remaining". */
  level: number;
  lowLevel: number;
  highLevel: number;
  low: boolean;
}

export type ReasonSeverity = 'error' | 'warning' | 'report';

export interface StateReason {
  keyword: string;
  severity: ReasonSeverity;
  raw: string;
}

export interface PrinterStatus {
  state: PrinterState;
  stateMessage: string;
  reasons: StateReason[];
  acceptingJobs: boolean;
  markers: Marker[];
  /** Lowest known toner level (0-100) or null. */
  tonerPercent: number | null;
  tonerLow: boolean;
  mediaEmpty: boolean;
  mediaJam: boolean;
  doorOpen: boolean;
  offline: boolean;
  /** True when there's an error-severity reason or state is stopped. */
  hasError: boolean;
  /** Short human summary for the kiosk ("Ready", "Out of paper", "Toner low (8%)"…). */
  summary: string;
  makeAndModel: string;
  name: string;
  info: string;
  location: string;
  uuid: string;
  formats: string[];
  mediaSupported: string[];
  mediaReady: string[];
  mediaDefault: string;
  /** Minimum unprintable margins over the media-col-database (mm), if advertised. */
  marginsMm: { top: number; right: number; bottom: number; left: number } | null;
  colorSupported: boolean;
  duplexSupported: boolean;
}

export function parseStateReason(raw: string): StateReason {
  const m = /^(.*)-(error|warning|report)$/.exec(raw);
  if (m) return { keyword: m[1]!, severity: m[2] as ReasonSeverity, raw };
  // RFC 8011: a reason without a suffix is an error (except "none")
  return { keyword: raw, severity: raw === 'none' ? 'report' : 'error', raw };
}

const STATE_NAMES: Record<number, PrinterState> = { 3: 'idle', 4: 'processing', 5: 'stopped' };

/** Extract printer status, markers (toner) and media from Get-Printer-Attributes. */
export function parsePrinterStatus(src: IppMessage | IppAttribute[]): PrinterStatus {
  const attrs = toAttrs(src);
  const stateNum = numbers(attrs, 'printer-state')[0];
  const state = (stateNum !== undefined && STATE_NAMES[stateNum]) || 'unknown';
  const reasons = strings(attrs, 'printer-state-reasons')
    .filter((r) => r && r !== 'none')
    .map(parseStateReason);
  const names = strings(attrs, 'marker-names');
  const types = strings(attrs, 'marker-types');
  const colors = strings(attrs, 'marker-colors');
  const levels = numbers(attrs, 'marker-levels');
  const lows = numbers(attrs, 'marker-low-levels');
  const highs = numbers(attrs, 'marker-high-levels');
  const n = Math.max(names.length, levels.length);
  const markers: Marker[] = [];
  for (let i = 0; i < n; i++) {
    const level = levels[i] ?? -1;
    const lowLevel = lows[i] ?? 10;
    markers.push({
      name: names[i] ?? `marker ${i + 1}`,
      type: types[i] ?? 'toner',
      color: colors[i] ?? '#000000',
      level,
      lowLevel,
      highLevel: highs[i] ?? 100,
      low: level >= 0 && level <= lowLevel,
    });
  }
  const known = markers.filter((m) => m.level >= 0 && /toner|ink/.test(m.type + m.name.toLowerCase()));
  const tonerPercent = known.length ? Math.min(...known.map((m) => m.level)) : null;
  const has = (k: string) => reasons.some((r) => r.keyword === k || r.keyword.startsWith(`${k}-`));
  const tonerLow = has('toner-low') || has('marker-supply-low') || has('toner-empty') || markers.some((m) => m.low);
  const mediaEmpty = has('media-empty') || has('media-needed');
  const mediaJam = has('media-jam');
  const doorOpen = has('door-open') || has('cover-open');
  const offline = has('offline') || has('shutdown');
  const hasError = state === 'stopped' || reasons.some((r) => r.severity === 'error');
  const accepting = values(attrs, 'printer-is-accepting-jobs')[0];

  let summary = 'Ready';
  if (mediaJam) summary = 'Paper jam';
  else if (mediaEmpty) summary = 'Out of paper';
  else if (doorOpen) summary = 'Cover open';
  else if (has('toner-empty') || has('marker-supply-empty')) summary = 'Toner empty';
  else if (offline) summary = 'Offline';
  else if (state === 'stopped') summary = 'Stopped';
  else if (state === 'processing') summary = 'Printing';
  if (tonerLow && summary === 'Ready') summary = tonerPercent !== null ? `Toner low (${tonerPercent}%)` : 'Toner low';
  else if (tonerLow && summary === 'Printing') summary = 'Printing · toner low';

  const formats = strings(attrs, 'document-format-supported');
  const sides = strings(attrs, 'sides-supported');

  return {
    state,
    stateMessage: strings(attrs, 'printer-state-message')[0] ?? '',
    reasons,
    acceptingJobs: accepting === undefined ? true : accepting === true,
    markers,
    tonerPercent,
    tonerLow,
    mediaEmpty,
    mediaJam,
    doorOpen,
    offline,
    hasError,
    summary,
    makeAndModel: strings(attrs, 'printer-make-and-model')[0] ?? '',
    name: strings(attrs, 'printer-name')[0] ?? '',
    info: strings(attrs, 'printer-info')[0] ?? '',
    location: strings(attrs, 'printer-location')[0] ?? '',
    uuid: strings(attrs, 'printer-uuid')[0] ?? '',
    formats,
    mediaSupported: strings(attrs, 'media-supported'),
    mediaReady: strings(attrs, 'media-ready'),
    mediaDefault: strings(attrs, 'media-default')[0] ?? '',
    marginsMm: parseMargins(attrs),
    colorSupported: values(attrs, 'color-supported')[0] === true,
    duplexSupported: sides.some((s) => s.startsWith('two-sided')),
  };
}

/** Smallest margins advertised by media-*-margin-supported or media-col-database (hundredths of mm → mm). */
export function parseMargins(attrs: IppAttribute[]): { top: number; right: number; bottom: number; left: number } | null {
  const side = (n: string) => {
    const v = numbers(attrs, `media-${n}-margin-supported`);
    return v.length ? Math.min(...v) / 100 : null;
  };
  let top = side('top');
  let right = side('right');
  let bottom = side('bottom');
  let left = side('left');
  if (top === null || right === null || bottom === null || left === null) {
    // fall back to media-col-database entries
    const db = values(attrs, 'media-col-database').filter((v): v is IppCollection => !!v && typeof v === 'object' && 'kind' in v && v.kind === 'collection');
    const mins = { top: Infinity, right: Infinity, bottom: Infinity, left: Infinity };
    for (const c of db) {
      for (const k of ['top', 'right', 'bottom', 'left'] as const) {
        const v = memberValue(c, `media-${k}-margin`);
        if (typeof v === 'number' && v < mins[k]) mins[k] = v;
      }
    }
    if (Number.isFinite(mins.top)) top ??= mins.top / 100;
    if (Number.isFinite(mins.right)) right ??= mins.right / 100;
    if (Number.isFinite(mins.bottom)) bottom ??= mins.bottom / 100;
    if (Number.isFinite(mins.left)) left ??= mins.left / 100;
  }
  if (top === null && right === null && bottom === null && left === null) return null;
  return { top: top ?? 4, right: right ?? 4, bottom: bottom ?? 4, left: left ?? 4 };
}

// ---------------------------------------------------------------------------------------------
// Media

/** Parse a PWG self-describing media name (e.g. iso_a6_105x148mm, na_letter_8.5x11in) to mm. */
export function parseMediaName(name: string): { width: number; height: number } | null {
  const m = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|in)$/.exec(name);
  if (!m) return null;
  const k = m[3] === 'in' ? 25.4 : 1;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { width: r(Number(m[1]) * k), height: r(Number(m[2]) * k) };
}

/** Build a media-col collection for Print-Job (dimensions in hundredths of mm). */
export function mediaColAttr(
  page: { width: number; height: number },
  o: { mediaType?: string; marginsMm?: number | null; source?: string } = {},
): IppAttribute {
  const members: IppAttribute[] = [
    attr.collection('media-size', [
      attr.integer('x-dimension', Math.round(page.width * 100)),
      attr.integer('y-dimension', Math.round(page.height * 100)),
    ]),
  ];
  if (o.mediaType) members.push(attr.keyword('media-type', o.mediaType));
  if (o.source) members.push(attr.keyword('media-source', o.source));
  if (o.marginsMm !== undefined && o.marginsMm !== null) {
    const v = Math.round(o.marginsMm * 100);
    for (const k of ['top', 'right', 'bottom', 'left']) members.push(attr.integer(`media-${k}-margin`, v));
  }
  return attr.collection('media-col', members);
}

/**
 * Is `media` usable on this printer? Checks media-supported by name and by size (±1 mm), and the
 * custom size range (custom_min_… / custom_max_…).
 */
export function mediaSupported(status: Pick<PrinterStatus, 'mediaSupported'>, media: string): boolean {
  if (status.mediaSupported.length === 0) return true; // unknown → try
  if (status.mediaSupported.includes(media)) return true;
  const want = parseMediaName(media);
  if (!want) return false;
  let min: { width: number; height: number } | null = null;
  let max: { width: number; height: number } | null = null;
  for (const m of status.mediaSupported) {
    const s = parseMediaName(m);
    if (!s) continue;
    if (m.startsWith('custom_min')) min = s;
    else if (m.startsWith('custom_max')) max = s;
    else if (Math.abs(s.width - want.width) <= 1 && Math.abs(s.height - want.height) <= 1) return true;
  }
  return !!(min && max && want.width >= min.width && want.height >= min.height && want.width <= max.width && want.height <= max.height);
}

export function jobStateName(n: number): string {
  return (
    { 3: 'pending', 4: 'pending-held', 5: 'processing', 6: 'processing-stopped', 7: 'canceled', 8: 'aborted', 9: 'completed' } as Record<number, string>
  )[n] ?? `unknown(${n})`;
}

export function isJobTerminal(n: number): boolean {
  return n >= 7;
}

export { attrValues };
