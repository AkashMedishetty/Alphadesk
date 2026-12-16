/**
 * MediaProfile → @orbit/pantum-driver job options for the `usb-direct` print path (the tablet drives
 * the USB Pantum BP2310 itself). Mapping table from badges/driver/README.md "Integrating usb-direct":
 *
 * | profile                 | driver                                             |
 * |-------------------------|----------------------------------------------------|
 * | A4/A5/A6/Letter/Legal   | same name                                          |
 * | B5 (ISO 176×250)        | ISOB5 (Pantum's "B5" is JIS 182×257)               |
 * | 4x6                     | { widthMm: 101.6, heightMm: 152.4 }                |
 * | Custom + W/H            | { widthMm, heightMm } (74.8–218 × 147.8–360 mm)    |
 * | mediaType               | MEDIA_TYPES (Card → Cardstock, Thin → Tissue)      |
 * | darkness                | 0/1/light → 0, 2/3/normal → 2, 4/5/dark → 4        |
 * | TonerSave=On/TonerMode  | tonerSave: true                                    |
 * | copies, collate         | same                                               |
 * | inputSlot, resolution   | ignored (auto feed, 600 dpi only)                  |
 *
 * Offsets/scale/orientation are already applied by our renderer into the bitmap. Pure: no driver
 * import, so it is unit-tested without the encoder and costs nothing in the initial bundle.
 */
import type { MediaProfile } from './types.ts';

export const PANTUM_DPI = 600;
/** The printer cannot print the outer 5 mm on any edge. */
export const PANTUM_MARGIN_MM = 5;
/** Custom-size limits of the BP2300-series PPD (mm). */
export const PANTUM_CUSTOM_LIMITS = { minW: 74.8, maxW: 218, minH: 147.8, maxH: 360 } as const;

export const PANTUM_MEDIA_TYPES = ['Plain', 'Thick', 'Envelope', 'Transparency', 'Cardstock', 'Tissue', 'Label'] as const;
export type PantumMediaType = (typeof PANTUM_MEDIA_TYPES)[number];

/** Named sizes we map by name (mm, portrait). Others go out as a custom size. */
const NAMED_MM: Record<string, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  A6: { width: 105, height: 148 },
  ISOB5: { width: 176, height: 250 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
  B6: { width: 125, height: 176 },
  Executive: { width: 184.2, height: 266.7 },
  Statement: { width: 139.7, height: 215.9 },
};

export type PantumPageSize = string | { widthMm: number; heightMm: number };

export interface PantumPlan {
  /** Driver `pageSize` option. */
  pageSize: PantumPageSize;
  /** Physical sheet the bitmap must cover (mm, portrait as fed). */
  sheetMm: { width: number; height: number };
  mediaType: PantumMediaType;
  darkness: 0 | 2 | 4;
  tonerSave: boolean;
  copies: number;
  collate: boolean;
  /** Problems that block printing (e.g. custom size outside the printer's limits). */
  errors: string[];
  /** Things staff should know (unknown paper type mapped to Plain, template ≠ sheet size…). */
  warnings: string[];
}

const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

/** Name of a driver size matching `w×h` mm (either orientation), if any. */
export function namedSizeFor(w: number, h: number): string | undefined {
  for (const [name, s] of Object.entries(NAMED_MM)) {
    if ((near(w, s.width) && near(h, s.height)) || (near(w, s.height) && near(h, s.width))) return name;
  }
  return undefined;
}

export function mapMediaType(v: string | null | undefined, warnings: string[] = []): PantumMediaType {
  if (!v) return 'Plain';
  const l = v.trim().toLowerCase();
  const alias: Record<string, PantumMediaType> = { card: 'Cardstock', thin: 'Tissue', heavy: 'Thick', labels: 'Label' };
  if (alias[l]) return alias[l];
  const hit = PANTUM_MEDIA_TYPES.find((m) => m.toLowerCase() === l);
  if (hit) return hit;
  warnings.push(`Paper type “${v}” is not offered by the Pantum driver — printing as Plain.`);
  return 'Plain';
}

export function mapDarkness(v: string | null | undefined): 0 | 2 | 4 {
  if (v === null || v === undefined || v === '') return 2;
  const l = String(v).trim().toLowerCase();
  if (['0', '1', 'light', 'lighter', 'low'].includes(l)) return 0;
  if (['4', '5', 'dark', 'darker', 'high'].includes(l)) return 4;
  return 2;
}

/**
 * Work out the driver options and sheet for a print. `pageMm` is the template's media page; the
 * profile (when given) decides the sheet. Without a profile the template page is the sheet.
 */
export function pantumPlan(profile: MediaProfile | null | undefined, pageMm: { width: number; height: number }): PantumPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  let pageSize: PantumPageSize;
  let sheet: { width: number; height: number };

  const ps = profile?.pageSize?.trim();
  if (ps && ps.toLowerCase() === 'custom') {
    const w = Number(profile?.customWmm);
    const h = Number(profile?.customHmm);
    if (!(w > 0 && h > 0)) {
      errors.push('Custom page size needs a width and a height (mm).');
      sheet = { ...pageMm };
    } else sheet = { width: w, height: h };
    pageSize = { widthMm: sheet.width, heightMm: sheet.height };
  } else if (ps && ps.toUpperCase() === 'B5') {
    pageSize = 'ISOB5';
    sheet = NAMED_MM.ISOB5!;
  } else if (ps && /^4x6$/i.test(ps)) {
    pageSize = { widthMm: 101.6, heightMm: 152.4 };
    sheet = { width: 101.6, height: 152.4 };
  } else if (ps && NAMED_MM[ps]) {
    pageSize = ps;
    sheet = NAMED_MM[ps]!;
  } else {
    if (ps) warnings.push(`Page size “${ps}” is not a Pantum size — using the template’s page.`);
    const portrait = { width: Math.min(pageMm.width, pageMm.height), height: Math.max(pageMm.width, pageMm.height) };
    const named = namedSizeFor(portrait.width, portrait.height);
    pageSize = named ?? { widthMm: portrait.width, heightMm: portrait.height };
    sheet = named ? NAMED_MM[named]! : portrait;
  }

  if (typeof pageSize === 'object') {
    const L = PANTUM_CUSTOM_LIMITS;
    if (pageSize.widthMm < L.minW || pageSize.widthMm > L.maxW || pageSize.heightMm < L.minH || pageSize.heightMm > L.maxH) {
      errors.push(
        `Custom size ${pageSize.widthMm}×${pageSize.heightMm} mm is outside the BP2310’s limits (${L.minW}–${L.maxW} × ${L.minH}–${L.maxH} mm). Print on A6 or a larger sheet.`,
      );
    }
  }

  const fits = (a: { width: number; height: number }, b: { width: number; height: number }) =>
    (a.width <= b.width + 1 && a.height <= b.height + 1) || (a.width <= b.height + 1 && a.height <= b.width + 1);
  if (!fits(pageMm, sheet)) errors.push(`The badge page (${pageMm.width}×${pageMm.height} mm) is larger than the paper (${sheet.width}×${sheet.height} mm).`);
  else if (!(near(Math.min(pageMm.width, pageMm.height), sheet.width) && near(Math.max(pageMm.width, pageMm.height), sheet.height)))
    warnings.push(`Template page ${pageMm.width}×${pageMm.height} mm is placed on ${sheet.width}×${sheet.height} mm paper.`);

  const opt = profile?.driverOptions ?? {};
  const tonerSave = /^(on|true|yes|1)$/i.test(opt.TonerSave ?? '') || /^(on|true|yes|1)$/i.test(opt.TonerMode ?? '');
  return {
    pageSize,
    sheetMm: { ...sheet },
    mediaType: mapMediaType(profile?.mediaType, warnings),
    darkness: tonerSave ? 0 : mapDarkness(profile?.darkness),
    tonerSave,
    copies: Math.min(999, Math.max(1, Math.round(profile?.copies ?? 1))),
    collate: profile?.collate ?? false,
    errors,
    warnings,
  };
}

/**
 * Driver options of the usb-direct backend, in the same `lpoptions -l` shape the station reports
 * (badges/station usb-direct backend), so the media-profile editor shows the same dropdowns.
 */
export const PANTUM_DIRECT_OPTIONS: Array<{ key: string; label: string; choices: string[]; default: string }> = [
  { key: 'PageSize', label: 'Media Size', choices: ['A4', 'A5', 'A6', 'B5', 'Letter', 'Legal', 'B6', 'Executive', 'Statement', 'Custom.WIDTHxHEIGHT'], default: 'A4' },
  { key: 'MediaType', label: 'Paper Type', choices: [...PANTUM_MEDIA_TYPES], default: 'Plain' },
  { key: 'InputSlot', label: 'Paper Source', choices: ['Auto'], default: 'Auto' },
  { key: 'Resolution', label: 'Resolution', choices: ['600dpi'], default: '600dpi' },
  { key: 'Density', label: 'Print Density', choices: ['0', '2', '4'], default: '2' },
  { key: 'TonerMode', label: 'Toner Save', choices: ['False', 'True'], default: 'False' },
];
