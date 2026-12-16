/**
 * Page geometry and media codes of the Pantum BP2300/BP2310 GDI stream ("PL" language).
 *
 * Everything here was measured black-box: the official CUPS filter was run on controlled rasters
 * and the bytes it emitted were compared (see FORMAT.md). Nothing is copied from Pantum files.
 */

export const DPI = 600;
/** Non-printable margin used by the driver on every edge: 14.17 pt (5.0 mm). */
export const MARGIN_PT = 14.17;
/** Same margin in 600-dpi pixels, as the driver uses for left/top placement (rounded). */
export const MARGIN_PX = Math.round((MARGIN_PT * DPI) / 72); // 118
/** Band height of the stream (each band is an independent JBIG image). */
export const BAND_ROWS = 256;

export interface NamedSize {
  /** PPD keyword */
  name: string;
  /** Paper-size code written in the page record (0 = custom/unknown to the printer). */
  code: number;
  /** Page size in whole points, as the CUPS chain puts it in the raster header. */
  ptW: number;
  ptH: number;
  label: string;
}

/**
 * Named sizes of the BP2300-series PPD with the code and integer point size observed in the
 * stream. Sizes with code 0 are sent as custom sizes by the official driver.
 */
export const NAMED_SIZES: readonly NamedSize[] = [
  { name: 'A4', code: 0x01, ptW: 595, ptH: 842, label: 'A4 (210 × 297 mm)' },
  { name: 'Letter', code: 0x02, ptW: 612, ptH: 792, label: 'Letter (8.5 × 11 in)' },
  { name: 'Legal', code: 0x04, ptW: 612, ptH: 1008, label: 'Legal (8.5 × 14 in)' },
  { name: 'B5', code: 0x05, ptW: 516, ptH: 729, label: 'JIS B5 (182 × 257 mm)' },
  { name: 'EnvMonarch', code: 0x06, ptW: 279, ptH: 540, label: 'Monarch envelope' },
  { name: 'EnvDL', code: 0x07, ptW: 312, ptH: 624, label: 'DL envelope (110 × 220 mm)' },
  { name: 'EnvC5', code: 0x08, ptW: 459, ptH: 649, label: 'C5 envelope (162 × 229 mm)' },
  { name: 'Com10Envelope', code: 0x09, ptW: 297, ptH: 684, label: 'No.10 envelope' },
  { name: 'A5', code: 0x0b, ptW: 420, ptH: 595, label: 'A5 (148 × 210 mm)' },
  { name: 'Postcard', code: 0x0c, ptW: 283, ptH: 420, label: 'Japanese postcard (100 × 148 mm)' },
  { name: '16K', code: 0x0e, ptW: 524, ptH: 737, label: '16K (185 × 260 mm)' },
  { name: 'Big16K', code: 0x0f, ptW: 553, ptH: 765, label: 'Big 16K (195 × 270 mm)' },
  { name: '32K', code: 0x10, ptW: 369, ptH: 524, label: '32K (130 × 185 mm)' },
  { name: 'Big32K', code: 0x11, ptW: 383, ptH: 553, label: 'Big 32K (135 × 195 mm)' },
  { name: 'A6', code: 0x13, ptW: 298, ptH: 420, label: 'A6 (105 × 148 mm)' },
  { name: 'ISOB5', code: 0x14, ptW: 499, ptH: 709, label: 'ISO B5 (176 × 250 mm)' },
  { name: 'Executive', code: 0x15, ptW: 522, ptH: 756, label: 'Executive (7.25 × 10.5 in)' },
  { name: 'Folio', code: 0x16, ptW: 612, ptH: 936, label: 'Folio (8.5 × 13 in)' },
  { name: 'Statement', code: 0x18, ptW: 396, ptH: 612, label: 'Statement (5.5 × 8.5 in)' },
  { name: 'EnvC6', code: 0x19, ptW: 323, ptH: 459, label: 'C6 envelope (114 × 162 mm)' },
  { name: 'ZL', code: 0x1a, ptW: 340, ptH: 652, label: 'ZL (120 × 230 mm)' },
  { name: 'B6', code: 0x1c, ptW: 354, ptH: 499, label: 'B6 (125 × 176 mm)' },
  // sent as custom sizes (code 0) by the official driver
  { name: 'Oficio', code: 0, ptW: 612, ptH: 965, label: 'Oficio (216 × 340 mm)' },
  { name: 'JapanesePostcard', code: 0, ptW: 420, ptH: 567, label: 'Postcard (148 × 200 mm)' },
  { name: 'Yougata4', code: 0, ptW: 298, ptH: 666, label: 'Yougata4 (105 × 235 mm)' },
  { name: 'Younaga3', code: 0, ptW: 340, ptH: 666, label: 'Younaga3 (120 × 235 mm)' },
  { name: 'Nagagata3', code: 0, ptW: 348, ptH: 666, label: 'Nagagata3 (120 × 235 mm)' },
  { name: 'Yougata2', code: 0, ptW: 331, ptH: 467, label: 'Yougata2 (114 × 162 mm)' },
];

/**
 * Raster width/height the printer gets for the named sizes that have a code. These come from a
 * table inside the driver (several are not derivable from the page size, e.g. A5 4736 rows).
 */
const NAMED_RASTER: Readonly<Record<number, readonly [number, number]>> = {
  0x01: [4736, 6780], 0x02: [4864, 6364], 0x04: [4864, 8164], 0x05: [4064, 5835],
  0x06: [2112, 4264], 0x07: [2368, 4961], 0x08: [3616, 5174], 0x09: [2240, 5464],
  0x0b: [3264, 4736], 0x0c: [2144, 3260], 0x0e: [4160, 5906], 0x0f: [4384, 6142],
  0x10: [2848, 4134], 0x11: [2976, 4371], 0x13: [2272, 3260], 0x14: [3936, 5670],
  0x15: [4128, 6064], 0x16: [4864, 7560], 0x18: [3072, 4864], 0x19: [2464, 3591],
  0x1a: [2624, 5197], 0x1c: [2720, 3922],
};

/** Custom-size limits from the PPD (points). */
export const CUSTOM_LIMITS_PT = { minW: 212, maxW: 618, minH: 419, maxH: 1021 } as const;

export interface PageGeometry {
  /** paper code (0 = custom) */
  code: number;
  ptW: number;
  ptH: number;
  /** raster width sent to the printer (multiple of 32) */
  width: number;
  /** raster height sent to the printer */
  height: number;
  /** custom-size record: full page size in device pixels (0 for named sizes) */
  pageWpx: number;
  pageHpx: number;
}

const MARGIN2_PX = (2 * MARGIN_PT * DPI) / 72; // 236.1667

/** Converts millimetres to whole points the way the CUPS chain does for custom sizes. */
export function mmToPt(mm: number): number {
  return Math.round((mm * 72) / 25.4);
}

/**
 * Geometry for a page of `ptW × ptH` points. A size that exactly matches a coded named size uses
 * the driver's table; anything else is a custom size:
 *   width  = ceil32(floor(pt_w × 600/72 − 2 × 14.17 × 600/72))
 *   height = ceil8 (floor(pt_h × 600/72 − 2 × 14.17 × 600/72))
 * (verified against the official filter for every width 150–699 pt and height 300–1099 pt).
 */
export function geometryForPoints(ptW: number, ptH: number): PageGeometry {
  if (!Number.isInteger(ptW) || !Number.isInteger(ptH) || ptW <= 0 || ptH <= 0) {
    throw new RangeError(`page size must be whole points, got ${ptW}x${ptH}`);
  }
  const named = NAMED_SIZES.find((s) => s.code !== 0 && s.ptW === ptW && s.ptH === ptH);
  if (named) {
    const [width, height] = NAMED_RASTER[named.code]!;
    return { code: named.code, ptW, ptH, width, height, pageWpx: 0, pageHpx: 0 };
  }
  const width = Math.ceil(Math.floor((ptW * DPI) / 72 - MARGIN2_PX) / 32) * 32;
  const height = Math.ceil(Math.floor((ptH * DPI) / 72 - MARGIN2_PX) / 8) * 8;
  if (width <= 0 || height <= 0) throw new RangeError(`page ${ptW}x${ptH} pt is smaller than the margins`);
  return {
    code: 0,
    ptW,
    ptH,
    width,
    height,
    pageWpx: Math.floor((ptW * DPI) / 72),
    pageHpx: Math.floor((ptH * DPI) / 72),
  };
}

export type PageSizeSpec = string | { widthMm: number; heightMm: number } | { widthPt: number; heightPt: number };

export function resolvePageSize(spec: PageSizeSpec): PageGeometry {
  if (typeof spec === 'string') {
    const n = NAMED_SIZES.find((s) => s.name.toLowerCase() === spec.toLowerCase());
    if (!n) throw new RangeError(`unknown page size "${spec}" (known: ${NAMED_SIZES.map((s) => s.name).join(', ')})`);
    return geometryForPoints(n.ptW, n.ptH);
  }
  if ('widthPt' in spec) return geometryForPoints(spec.widthPt, spec.heightPt);
  return geometryForPoints(mmToPt(spec.widthMm), mmToPt(spec.heightMm));
}

/** Media types of the PPD (`MediaType`) → code byte and the "heavy media" flag byte. */
export const MEDIA_TYPES = {
  Plain: { code: 0, heavy: 0 },
  Thick: { code: 1, heavy: 1 },
  Envelope: { code: 2, heavy: 1 },
  Transparency: { code: 3, heavy: 1 },
  Cardstock: { code: 4, heavy: 1 },
  Tissue: { code: 5, heavy: 0 },
  Label: { code: 6, heavy: 1 },
} as const;
export type MediaType = keyof typeof MEDIA_TYPES;

/** Density (`Density` PPD option): 0 = lighter, 2 = normal, 4 = darker. Toner save forces 0. */
export type Density = 0 | 2 | 4;
