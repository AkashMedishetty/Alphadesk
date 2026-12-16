/**
 * Encoder for the USB page language of the Pantum BP2300 / BP2310 series ("PL" GDI stream):
 * PJL wrapper + checksummed binary records + per-band JBIG1 images. See FORMAT.md.
 *
 * Isomorphic (browser + Node): no Node or DOM APIs.
 */

import { screenBit } from './halftone.ts';
import { createPacked, encodeJbigStripes, type PackedBitmap } from './jbig.ts';
import {
  BAND_ROWS,
  DPI,
  MARGIN_PX,
  MEDIA_TYPES,
  resolvePageSize,
  type Density,
  type MediaType,
  type PageGeometry,
  type PageSizeSpec,
} from './media.ts';

/** 8-bit grayscale bitmap, 0 = black, 255 = white (same shape as @orbit/badge-core's GrayBitmap). */
export interface GrayBitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface PantumJobOptions {
  /** Named PPD size ('A4', 'A6', …), `{widthMm, heightMm}` or `{widthPt, heightPt}`. Default A4. */
  pageSize?: PageSizeSpec;
  /** Shorthand for `pageSize: {widthMm, heightMm}`. */
  customMm?: { width: number; height: number };
  /** PPD MediaType. Default Plain. */
  mediaType?: MediaType;
  /**
   * Paper source. The BP2300-series stream has no tray field (the PPD exposes no InputSlot);
   * the printer picks the source itself. Only 'auto' is accepted.
   */
  inputSlot?: 'auto';
  /** Only 600 dpi exists for this series (the PPD's 1200-dpi choice is commented out). */
  dpi?: 600;
  /** Print density 0 (lighter) / 2 (normal) / 4 (darker). Default 2. */
  darkness?: Density;
  /** Toner save. The official driver implements it as density 0 (and forbids other densities). */
  tonerSave?: boolean;
  /** Copies (1–999). Written into every page header; the printer makes the copies. */
  copies?: number;
  /**
   * Multi-page jobs with copies > 1: the official driver lets the printer repeat each page
   * (uncollated). `collate: true` instead repeats the whole page sequence with copies = 1.
   */
  collate?: boolean;
  /** NegativePrint option: invert the printed area (padding included, like the driver). */
  negative?: boolean;
  /** ImageRotation option: rotate the printed raster by 180°. */
  rotate180?: boolean;
  /**
   * What the input bitmaps cover. 'page' (default): the whole sheet at 600 dpi — the driver's
   * 5 mm margins are cropped off (118 px left/top). 'printable': already the printable area,
   * placed at the printer raster's top-left exactly like the CUPS raster the filter receives.
   */
  origin?: 'page' | 'printable';
  /** @PJL JOBOWNER value (the official filter sends the host name). Default 'orbit'. */
  jobOwner?: string;
  /** @PJL JOBTIME (local time). Default: now. */
  jobTime?: Date;
}

const UEL = '\x1b%-12345X';

function ascii(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
  return out;
}

/** PJL values must stay on one printable-ASCII line. */
function pjlValue(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, '?').slice(0, 64);
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** JOBTIME is written as minute:hour:day:month:year in local time. */
export function formatJobTime(d: Date): string {
  return `${pad2(d.getMinutes())}:${pad2(d.getHours())}:${pad2(d.getDate())}:${pad2(d.getMonth() + 1)}:${d.getFullYear()}`;
}

class Writer {
  private buf = new Uint8Array(1 << 16);
  length = 0;
  private ensure(n: number) {
    if (this.length + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const b = new Uint8Array(cap);
    b.set(this.buf.subarray(0, this.length));
    this.buf = b;
  }
  bytes(b: ArrayLike<number>) {
    this.ensure(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }
  zeros(n: number) {
    this.ensure(n);
    this.buf.fill(0, this.length, this.length + n);
    this.length += n;
  }
  /** Record: 0x0B, total length, command, payload…, checksum (all bytes sum to 0 mod 256). */
  record(cmd: number, payload: ArrayLike<number> = []) {
    const len = payload.length + 4;
    if (len > 255) throw new RangeError('record too long');
    let sum = 0x0b + len + cmd;
    for (let i = 0; i < payload.length; i++) sum += payload[i]!;
    this.bytes([0x0b, len, cmd]);
    this.bytes(payload);
    this.bytes([(256 - (sum & 0xff)) & 0xff]);
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

/** The per-page toner/dot counter: floor(black pixels / 1000) as three base-64 digits. */
export function dotCountField(blackPixels: number): [number, number, number] {
  const v = Math.floor(blackPixels / 1000);
  return [v & 63, (v >>> 6) & 63, Math.min(255, Math.floor(v / 4096))];
}

const POPCOUNT = new Uint8Array(256);
for (let i = 1; i < 256; i++) POPCOUNT[i] = (i & 1) + POPCOUNT[i >> 1]!;

export function countBlack(img: PackedBitmap): number {
  let n = 0;
  const d = img.data;
  for (let i = 0; i < d.length; i++) n += POPCOUNT[d[i]!]!;
  return n;
}

/**
 * Builds the 1-bit printer raster for one page: the bitmap is placed at the raster's top-left
 * (after cropping the margins for origin 'page'; see below for wider bitmaps), padded white /
 * cropped to the printer size,
 * optionally rotated 180°, screened with the driver's 16×16 threshold matrix, optionally inverted.
 */
export function rasterizePage(
  page: GrayBitmap,
  geom: PageGeometry,
  opts: { origin?: 'page' | 'printable'; negative?: boolean; rotate180?: boolean } = {},
): PackedBitmap {
  const W = geom.width;
  const H = geom.height;
  const isPage = (opts.origin ?? 'page') === 'page';
  // 'page': drop the driver margins (what Ghostscript's imageable-area raster corresponds to).
  // 'printable': the official filter's own placement rule — a narrower raster is left-aligned,
  // a wider one is cropped centred (floor((w − W) / 2) from the left); rows are always top-aligned.
  const offX = isPage ? MARGIN_PX : page.width > W ? Math.floor((page.width - W) / 2) : 0;
  const offY = isPage ? MARGIN_PX : 0;
  const out = createPacked(W, H);
  const stride = out.stride;
  const od = out.data;
  const src = page.data;
  const sw = page.width;
  const sh = page.height;
  if (src.length < sw * sh) throw new RangeError('bitmap data shorter than width*height');
  const rot = !!opts.rotate180;
  for (let y = 0; y < H; y++) {
    const sy = (rot ? H - 1 - y : y) + offY;
    const rowIn = sy >= 0 && sy < sh;
    const srcRow = sy * sw;
    const o = y * stride;
    for (let bx = 0; bx < stride; bx++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) {
        const x = (bx << 3) | k;
        const sx = (rot ? W - 1 - x : x) + offX;
        if (rowIn && sx >= 0 && sx < sw) {
          const g = src[srcRow + sx]!;
          if (g === 0 || (g !== 255 && screenBit(g, x, y))) byte |= 0x80 >> k;
        }
      }
      od[o + bx] = byte;
    }
  }
  if (opts.negative) for (let i = 0; i < od.length; i++) od[i] = ~od[i]! & 0xff;
  return out;
}

interface NormalizedOptions {
  geom: PageGeometry;
  media: (typeof MEDIA_TYPES)[MediaType];
  density: Density;
  copies: number;
  collate: boolean;
  negative: boolean;
  rotate180: boolean;
  origin: 'page' | 'printable';
  jobOwner: string;
  jobTime: Date;
}

export function normalizeOptions(opts: PantumJobOptions = {}): NormalizedOptions {
  if (opts.dpi !== undefined && opts.dpi !== DPI) throw new RangeError('the BP2300 series prints at 600 dpi only');
  if (opts.inputSlot !== undefined && opts.inputSlot !== 'auto') {
    throw new RangeError('the BP2300-series stream has no paper-source field; use inputSlot "auto"');
  }
  const spec: PageSizeSpec = opts.customMm
    ? { widthMm: opts.customMm.width, heightMm: opts.customMm.height }
    : (opts.pageSize ?? 'A4');
  const geom = resolvePageSize(spec);
  const mt = opts.mediaType ?? 'Plain';
  const media = MEDIA_TYPES[mt];
  if (!media) throw new RangeError(`unknown media type "${mt}" (known: ${Object.keys(MEDIA_TYPES).join(', ')})`);
  let density: Density = opts.darkness ?? 2;
  if (density !== 0 && density !== 2 && density !== 4) throw new RangeError('darkness must be 0, 2 or 4');
  if (opts.tonerSave) density = 0;
  const copies = opts.copies ?? 1;
  if (!Number.isInteger(copies) || copies < 1 || copies > 999) throw new RangeError('copies must be 1..999');
  return {
    geom,
    media,
    density,
    copies,
    collate: !!opts.collate,
    negative: !!opts.negative,
    rotate180: !!opts.rotate180,
    origin: opts.origin ?? 'page',
    jobOwner: opts.jobOwner ?? 'orbit',
    jobTime: opts.jobTime ?? new Date(),
  };
}

/** Encodes an already-rasterized 1-bit page (W×H must equal the geometry). */
function writePage(w: Writer, img: PackedBitmap, o: NormalizedOptions, pageNo: number, copies: number) {
  const g = o.geom;
  if (img.width !== g.width || img.height !== g.height) throw new RangeError('page raster size mismatch');
  w.zeros(2);
  w.record(0x12, [g.code, o.media.code, 0x3c, 0x3c, o.media.heavy, 0x00, ...u16(copies), 0, 0, 0, 0, ...u16(pageNo)]);
  w.zeros(2);
  w.record(0x13, g.code === 0 ? [...u16(g.pageWpx), ...u16(g.pageHpx), ...u16(g.width), ...u16(g.height)] : [0, 0, 0, 0, 0, 0, 0, 0]);
  w.zeros(2);
  w.record(0x19, dotCountField(countBlack(img)));
  w.zeros(2);
  w.record(0x0c, [0x00, 0x20, ...u16(g.width), ...u16(g.height), 0, 0, 0, 0, 0, 0, 0, 0]);
  const stride = img.stride;
  for (let y0 = 0; y0 < g.height; y0 += BAND_ROWS) {
    const rows = Math.min(BAND_ROWS, g.height - y0);
    const band: PackedBitmap = {
      width: g.width,
      height: rows,
      stride,
      data: img.data.subarray(y0 * stride, (y0 + rows) * stride),
    };
    const jbig = encodeJbigStripes(band, { twoLine: true, typicalPrediction: true });
    w.record(0x1a, [
      0x00, 0x00, 0x01, 0x00, // BIH: DL=0, D=0, P=1, fill
      ...u32(g.width), ...u32(rows), ...u32(rows), // XD, YD, L0 (little-endian here)
      0x00, 0x00, 0x03, 0x58, // MX=0, MY=0, order=ILEAVE|SMID, options=LRLTWO|TPDON|TPBON
      ...u32(jbig.length), ...u32(jbig.length),
      ...u32(0), ...u32(y0), ...u32(3), ...u32(0),
    ]);
    w.bytes(jbig);
  }
  w.zeros(2);
  w.record(0x18);
}

/**
 * Encodes a complete print job for the Pantum BP2300/BP2310 series.
 * @param pages gray bitmaps at 600 dpi (0 = black, 255 = white); see `origin` for the coordinate frame.
 * @returns the exact byte stream to write to the printer's USB bulk-OUT endpoint.
 */
export function encodePantumJob(pages: readonly GrayBitmap[], opts: PantumJobOptions = {}): Uint8Array {
  if (pages.length === 0) throw new RangeError('no pages');
  const o = normalizeOptions(opts);
  const w = new Writer();
  w.bytes(ascii(`${UEL}@PJL\r\n@PJL JOBTIME=${formatJobTime(o.jobTime)}\r\n@PJL JOBOWNER=${pjlValue(o.jobOwner)}\r\n@PJL ENTER LANGUAGE=PL\r\n`));
  w.zeros(2);
  w.record(0x1f, [0x00]);
  w.zeros(2);
  w.record(0x11, [0x10, 0x01, 0x00, 0x00, 0x00]);
  w.zeros(2);
  w.record(0x15, [o.density]);
  w.zeros(2);
  const rasters = pages.map((p) => rasterizePage(p, o.geom, o));
  const repeat = o.collate && pages.length > 1 ? o.copies : 1;
  const perPageCopies = repeat > 1 ? 1 : o.copies;
  let pageNo = 1;
  for (let r = 0; r < repeat; r++) for (const img of rasters) writePage(w, img, o, pageNo++, perPageCopies);
  w.record(0x17);
  w.bytes(ascii(`${UEL}@PJL\r\n@PJL EOJ\r\n${UEL}\r\n`));
  return w.result();
}
