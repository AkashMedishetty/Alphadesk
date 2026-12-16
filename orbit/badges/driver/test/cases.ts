/**
 * Deterministic differential-test matrix shared by the fixture generator (which runs the official
 * Pantum filter on these exact bitmaps) and the tests (which run our encoder on the same bitmaps).
 */

import type { GrayBitmap, PantumJobOptions } from '../src/pantum.ts';
import { resolvePageSize, type PageSizeSpec } from '../src/media.ts';

export interface DiffCase {
  name: string;
  pageSize: PageSizeSpec;
  /** options for our encoder (origin is always 'printable' here: bitmaps are the filter's raster) */
  opts: PantumJobOptions;
  /** raster size relative to the printer raster: 'gs' ≈ what Ghostscript renders, or explicit deltas */
  raster?: { dw: number; dh: number };
  pages: Array<(w: number, h: number) => GrayBitmap>;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function blank(w: number, h: number): GrayBitmap {
  const data = new Uint8Array(w * h);
  data.fill(255);
  return { width: w, height: h, data };
}
function rect(b: GrayBitmap, x: number, y: number, w: number, h: number, v: number) {
  for (let yy = Math.max(0, y); yy < Math.min(b.height, y + h); yy++) {
    const x0 = Math.max(0, x);
    const x1 = Math.min(b.width, x + w);
    if (x1 > x0) b.data.fill(v, yy * b.width + x0, yy * b.width + x1);
  }
}

export const PATTERNS = {
  blank: () => (w: number, h: number) => blank(w, h),
  full: () => (w: number, h: number) => {
    const b = blank(w, h);
    b.data.fill(0);
    return b;
  },
  pixel: (x: number, y: number) => (w: number, h: number) => {
    const b = blank(w, h);
    rect(b, x, y, 1, 1, 0);
    return b;
  },
  square: (x: number, y: number, s: number) => (w: number, h: number) => {
    const b = blank(w, h);
    rect(b, x, y, s, s, 0);
    return b;
  },
  /** frame on all edges, diagonals, "text" blocks, a solid category band, QR-like block */
  badge: (seed: number) => (w: number, h: number) => {
    const r = mulberry32(seed);
    const b = blank(w, h);
    rect(b, 0, 0, w, 3, 0);
    rect(b, 0, h - 3, w, 3, 0);
    rect(b, 0, 0, 3, h, 0);
    rect(b, w - 3, 0, 3, h, 0);
    for (let i = 0; i < Math.min(w, h); i++) {
      b.data[i * w + i] = 0;
      b.data[i * w + (w - 1 - i)] = 0;
    }
    // text-ish lines of glyph boxes
    for (let line = 0; line < 12; line++) {
      const y = 80 + line * 70;
      if (y + 40 > h) break;
      let x = 60;
      while (x < w - 80) {
        const gw = 12 + Math.floor(r() * 30);
        if (r() < 0.85) {
          rect(b, x, y, gw, 40, 0);
          rect(b, x + 4, y + 6, gw - 8, 10, 255);
        }
        x += gw + 6 + (r() < 0.15 ? 20 : 0);
      }
    }
    // category band with white "text"
    const by = Math.floor(h * 0.7);
    rect(b, 0, by, w, 160, 0);
    for (let x = 100; x < w - 100; x += 60) rect(b, x, by + 50, 36, 60, 255);
    // QR-like module block
    const m = 12;
    const qx = Math.floor(w / 2) - 150;
    const qy = Math.floor(h * 0.4);
    for (let yy = 0; yy < 25; yy++) for (let xx = 0; xx < 25; xx++) if (r() < 0.5) rect(b, qx + xx * m, qy + yy * m, m, m, 0);
    return b;
  },
  /** horizontal gray ramps and flat gray patches (exercise the screen) */
  gray: () => (w: number, h: number) => {
    const b = blank(w, h);
    for (let y = 100; y < Math.min(h, 400); y++) for (let x = 0; x < w; x++) b.data[y * w + x] = Math.floor((x * 255) / (w - 1));
    for (let i = 0; i < 16; i++) rect(b, 40 + i * 120, 500, 100, 100, i * 17);
    return b;
  },
  /** random gray noise block — worst case for the arithmetic coder */
  noise: (seed: number, nw: number, nh: number) => (w: number, h: number) => {
    const r = mulberry32(seed);
    const b = blank(w, h);
    for (let y = 300; y < Math.min(h, 300 + nh); y++) for (let x = 200; x < Math.min(w, 200 + nw); x++) b.data[y * w + x] = Math.floor(r() * 256);
    return b;
  },
};

/** Size of the CUPS raster we feed the filter: the printer raster plus/minus a delta. */
export function rasterSize(c: DiffCase): { w: number; h: number } {
  const g = resolvePageSize(c.pageSize);
  const d = c.raster ?? { dw: -12, dh: 0 };
  return { w: Math.max(1, g.width + d.dw), h: Math.max(1, g.height + d.dh) };
}

const named = [
  'A4', 'Letter', 'Legal', 'B5', 'EnvMonarch', 'EnvDL', 'EnvC5', 'Com10Envelope', 'A5', 'Postcard',
  '16K', 'Big16K', '32K', 'Big32K', 'A6', 'ISOB5', 'Executive', 'Folio', 'Statement', 'EnvC6', 'ZL', 'B6',
  'Oficio', 'JapanesePostcard', 'Yougata4', 'Younaga3', 'Nagagata3', 'Yougata2',
];

export const CASES: DiffCase[] = [
  { name: 'a4-blank', pageSize: 'A4', opts: {}, pages: [PATTERNS.blank()] },
  { name: 'a4-full-black', pageSize: 'A4', opts: {}, pages: [PATTERNS.full()] },
  { name: 'a4-pixel-0-0', pageSize: 'A4', opts: {}, pages: [PATTERNS.pixel(0, 0)] },
  { name: 'a4-pixel-777-4321', pageSize: 'A4', opts: {}, pages: [PATTERNS.pixel(777, 4321)] },
  { name: 'a4-pixel-last', pageSize: 'A4', opts: {}, raster: { dw: 0, dh: 0 }, pages: [PATTERNS.pixel(4735, 6779)] },
  { name: 'a4-square', pageSize: 'A4', opts: {}, pages: [PATTERNS.square(716, 5232, 834)] },
  { name: 'a4-badge', pageSize: 'A4', opts: {}, pages: [PATTERNS.badge(1)] },
  { name: 'a4-raster-larger', pageSize: 'A4', opts: {}, raster: { dw: 300, dh: 400 }, pages: [PATTERNS.full()] },
  { name: 'a4-raster-wider-badge', pageSize: 'A4', opts: {}, raster: { dw: 37, dh: 50 }, pages: [PATTERNS.badge(3)] },
  { name: 'a6-raster-wider-gray-rot', pageSize: 'A6', opts: { rotate180: true }, raster: { dw: 64, dh: -30 }, pages: [PATTERNS.gray()] },
  { name: 'a4-raster-smaller', pageSize: 'A4', opts: {}, raster: { dw: -1000, dh: -2000 }, pages: [PATTERNS.badge(2)] },
  ...named.map((n, i) => ({ name: `size-${n}`, pageSize: n, opts: {}, pages: [PATTERNS.badge(10 + i)] }) as DiffCase),
  { name: 'custom-100x150', pageSize: { widthPt: 283, heightPt: 425 }, opts: {}, pages: [PATTERNS.badge(40)] },
  { name: 'custom-100x158', pageSize: { widthPt: 283, heightPt: 448 }, opts: {}, pages: [PATTERNS.badge(41)] },
  { name: 'custom-80x200', pageSize: { widthPt: 227, heightPt: 567 }, opts: {}, pages: [PATTERNS.badge(42)] },
  { name: 'custom-min', pageSize: { widthPt: 212, heightPt: 419 }, opts: {}, pages: [PATTERNS.badge(43)] },
  { name: 'custom-max', pageSize: { widthPt: 618, heightPt: 1021 }, opts: {}, pages: [PATTERNS.badge(44)] },
  { name: 'custom-297x420pt', pageSize: { widthPt: 297, heightPt: 420 }, opts: {}, pages: [PATTERNS.badge(45)] },
  ...(['Plain', 'Thick', 'Envelope', 'Transparency', 'Cardstock', 'Tissue', 'Label'] as const).map(
    (mt) => ({ name: `media-${mt}`, pageSize: 'A6', opts: { mediaType: mt }, pages: [PATTERNS.badge(50)] }) as DiffCase,
  ),
  { name: 'density-0', pageSize: 'A6', opts: { darkness: 0 }, pages: [PATTERNS.badge(60)] },
  { name: 'density-4', pageSize: 'A6', opts: { darkness: 4 }, pages: [PATTERNS.badge(60)] },
  { name: 'toner-save', pageSize: 'A6', opts: { tonerSave: true }, pages: [PATTERNS.badge(60)] },
  { name: 'copies-2', pageSize: 'A6', opts: { copies: 2 }, pages: [PATTERNS.badge(61)] },
  { name: 'copies-3', pageSize: 'A4', opts: { copies: 3 }, pages: [PATTERNS.badge(61)] },
  { name: 'copies-250', pageSize: 'A6', opts: { copies: 250 }, pages: [PATTERNS.badge(61)] },
  { name: 'two-pages', pageSize: 'A4', opts: {}, pages: [PATTERNS.badge(70), PATTERNS.square(2000, 3000, 100)] },
  { name: 'three-pages-blank-middle', pageSize: 'A6', opts: { copies: 2, mediaType: 'Cardstock' }, pages: [PATTERNS.badge(71), PATTERNS.blank(), PATTERNS.badge(72)] },
  { name: 'gray-a6', pageSize: 'A6', opts: {}, pages: [PATTERNS.gray()] },
  { name: 'gray-a4-rotated', pageSize: 'A4', opts: { rotate180: true }, pages: [PATTERNS.gray()] },
  { name: 'gray-a5-negative', pageSize: 'A5', opts: { negative: true }, pages: [PATTERNS.gray()] },
  { name: 'gray-custom-rot-neg', pageSize: { widthPt: 283, heightPt: 425 }, opts: { negative: true, rotate180: true }, raster: { dw: -18, dh: -4 }, pages: [PATTERNS.gray()] },
  { name: 'badge-a6-rotated', pageSize: 'A6', opts: { rotate180: true, mediaType: 'Label', darkness: 4 }, pages: [PATTERNS.badge(80)] },
  { name: 'noise-a6', pageSize: 'A6', opts: {}, pages: [PATTERNS.noise(90, 600, 400)] },
];
