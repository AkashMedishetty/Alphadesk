/** Helpers for the printer setup screen (pure, tested). */
import type { DriverOption, MediaProfile } from './types.ts';

/** Parse an IEEE-1284 Device ID ("MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;…"). Keys are upper-cased and long forms mapped. */
export function parseDeviceId(id: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!id) return out;
  const alias: Record<string, string> = { MANUFACTURER: 'MFG', MODEL: 'MDL', 'COMMAND SET': 'CMD', CLASS: 'CLS', DESCRIPTION: 'DES' };
  for (const part of id.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    let k = part.slice(0, i).trim().toUpperCase();
    k = alias[k] ?? k;
    const v = part.slice(i + 1).trim();
    if (v && !(k in out)) out[k] = v;
  }
  return out;
}

export interface DriverlessVerdict {
  commandSets: string[];
  driverless: boolean;
  formats: string[];
  note: string;
}

/** Can this printer work without the vendor driver, judging by its command set? */
export function driverlessHint(deviceId: string | undefined | null): DriverlessVerdict {
  const d = parseDeviceId(deviceId);
  const cmds = (d.CMD ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const up = cmds.map((c) => c.toUpperCase());
  const formats: string[] = [];
  if (up.some((c) => c.includes('PWG') || c === 'PWGRASTER')) formats.push('PWG Raster');
  if (up.some((c) => c === 'URF' || c.includes('APPLERASTER') || c.includes('AIRPRINT'))) formats.push('Apple Raster (URF)');
  if (up.some((c) => c.includes('PDF'))) formats.push('PDF');
  if (up.some((c) => c.includes('PCLM'))) formats.push('PCLm');
  const generic = up.some((c) => /^PCL ?(5|6|XL)|^PCLXL|^POSTSCRIPT|^PS$|^PCL$/.test(c));
  if (generic) formats.push('PCL/PostScript (generic CUPS driver)');
  const driverless = formats.length > 0 && !(formats.length === 1 && generic && !up.some((c) => c.includes('PDF')));
  let note: string;
  if (!cmds.length) note = 'No IEEE-1284 command set reported. Use the Pantum driver (CUPS backend).';
  else if (formats.some((f) => f.startsWith('PWG') || f.startsWith('Apple') || f === 'PDF' || f === 'PCLm'))
    note = 'This printer understands a driverless format — the IPP backend (or IPP-over-USB) can work without the vendor driver.';
  else if (generic) note = 'Speaks a standard page language: a generic CUPS PCL/PostScript driver may work, the Pantum driver is still recommended.';
  else note = `Proprietary command set (${cmds.join(', ')}): needs Pantum’s own driver — use the CUPS backend on the station.`;
  return { commandSets: cmds, driverless, formats, note };
}

/** Driver option lookup helpers for the media-profile editor. */
export function optionChoices(opts: DriverOption[], key: string): string[] {
  return opts.find((o) => o.key.toLowerCase() === key.toLowerCase())?.choices ?? [];
}

export const PROFILE_KEYS = {
  pageSize: 'PageSize',
  mediaType: 'MediaType',
  inputSlot: 'InputSlot',
  resolution: 'Resolution',
};

/** Options other than the ones mapped to first-class profile fields (shown under "More driver options"). */
export function extraOptions(opts: DriverOption[]): DriverOption[] {
  const known = new Set(['pagesize', 'mediatype', 'inputslot', 'resolution', 'tonerdarkness', 'darkness', 'density', 'printdensity']);
  return opts.filter((o) => !known.has(o.key.toLowerCase()));
}

/** The darkness/density option key the driver uses, if any. */
export function darknessKey(opts: DriverOption[]): string | undefined {
  return opts.find((o) => /darkness|density/i.test(o.key))?.key;
}

/** Page sizes offered by the driver, with "Custom" when the PPD allows custom sizes. */
export function pageSizeChoices(opts: DriverOption[]): string[] {
  const raw = optionChoices(opts, 'PageSize');
  const base = raw.length ? raw : ['A4', 'A5', 'A6', 'Letter'];
  const named = base.filter((c) => !/^custom/i.test(c));
  const custom = base.some((c) => /^custom/i.test(c)) || !raw.length;
  return custom ? [...named, 'Custom'] : named;
}

/** "Heaviest" media type the driver offers — the suggested starting point for synthetic/non-tear paper. */
export function suggestSyntheticMediaType(opts: DriverOption[]): string | undefined {
  const choices = optionChoices(opts, 'MediaType');
  // Ascending preference. Label mode (slowest fuser speed, highest heat) suits laser-rated synthetic sheets best.
  const rank = ['thick', 'heavy', 'card', 'cardstock', 'thicker', 'extra thick', 'heavy2', 'heavy3', 'label'];
  let best: string | undefined;
  let bestScore = -1;
  for (const c of choices) {
    const l = c.toLowerCase();
    const s = rank.findIndex((r) => l.includes(r));
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

/** Validate a media profile before saving. Returns human-readable problems. */
export function validateProfile(p: MediaProfile, opts: DriverOption[]): string[] {
  const errs: string[] = [];
  if (!p.name.trim()) errs.push('Give the profile a name.');
  if (p.pageSize === 'Custom') {
    if (!(Number(p.customWmm) >= 50 && Number(p.customWmm) <= 216)) errs.push('Custom width must be 50–216 mm.');
    if (!(Number(p.customHmm) >= 50 && Number(p.customHmm) <= 356)) errs.push('Custom height must be 50–356 mm.');
  }
  if (Math.abs(p.offsetXmm) > 10 || Math.abs(p.offsetYmm) > 10) errs.push('Calibration offsets above 10 mm look wrong — re-measure.');
  if (p.scalePct < 90 || p.scalePct > 110) errs.push('Scale should stay within 90–110 %.');
  if (p.printableMarginMm < 0 || p.printableMarginMm > 15) errs.push('Printable margin must be 0–15 mm.');
  if (p.copies < 1 || p.copies > 50) errs.push('Copies must be 1–50.');
  for (const [k, v] of Object.entries(p.driverOptions)) {
    const o = opts.find((x) => x.key === k);
    if (o && o.choices.length && !o.choices.includes(v)) errs.push(`${o.label}: “${v}” is not offered by the driver.`);
  }
  for (const [field, key] of [['mediaType', 'MediaType'], ['inputSlot', 'InputSlot'], ['resolution', 'Resolution']] as const) {
    const v = p[field];
    const ch = optionChoices(opts, key);
    if (v && ch.length && !ch.includes(v)) errs.push(`${key} “${v}” is not offered by the driver.`);
  }
  return errs;
}

/** The `lp -o` options a profile turns into (shown to staff so they can see exactly what is sent). */
export function lpOptions(p: MediaProfile, opts: DriverOption[]): string[] {
  const o: string[] = [];
  if (p.pageSize === 'Custom' && p.customWmm && p.customHmm) o.push(`PageSize=Custom.${p.customWmm}x${p.customHmm}mm`);
  else if (p.pageSize) o.push(`PageSize=${p.pageSize}`);
  if (p.mediaType) o.push(`MediaType=${p.mediaType}`);
  if (p.inputSlot) o.push(`InputSlot=${p.inputSlot}`);
  if (p.resolution) o.push(`Resolution=${p.resolution}`);
  const dk = darknessKey(opts);
  if (p.darkness && dk) o.push(`${dk}=${p.darkness}`);
  for (const [k, v] of Object.entries(p.driverOptions)) o.push(`${k}=${v}`);
  o.push('fit-to-page=false', 'scaling=100');
  if (p.orientation === 'landscape') o.push('landscape');
  if (p.copies > 1 && p.collate) o.push('collate=true');
  return o;
}

export function blankProfile(printerId?: string | null): MediaProfile {
  return {
    id: `new-${Date.now().toString(36)}`,
    name: '',
    printerId: printerId ?? null,
    pageSize: 'A4',
    customWmm: null,
    customHmm: null,
    mediaType: undefined,
    inputSlot: undefined,
    darkness: undefined,
    resolution: undefined,
    driverOptions: {},
    offsetXmm: 0,
    offsetYmm: 0,
    scalePct: 100,
    printableMarginMm: 4.2,
    bleedSafeMm: 3,
    copies: 1,
    orientation: 'portrait',
    collate: true,
    notes: '',
  };
}
