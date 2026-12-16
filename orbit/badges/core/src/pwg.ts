/**
 * PWG Raster (PWG 5102.4-2012) encoder/decoder for 8-bit sGray (and 24-bit sRGB decode).
 *
 * Stream = "RaS2" sync word, then for each page a 1796-byte big-endian page header (the CUPS v2 header
 * layout) followed by the compressed pixel data (see rle.ts). Isomorphic.
 */
import { type GrayBitmap } from './bitmap.ts';
import { ByteWriter, decodeRasterPixels, encodeRasterPixels } from './rle.ts';

export const PWG_SYNC = 'RaS2';
export const PWG_HEADER_SIZE = 1796;

/** cupsColorSpace values used by PWG. */
export const PWG_COLORSPACE = { sgray: 18, srgb: 19, adobergb: 20, black: 3, cmyk: 6 } as const;

export interface PwgPageHeader {
  mediaClass: string; // "PwgRaster"
  mediaColor: string;
  mediaType: string;
  printContentOptimize: string; // OutputType field
  cutMedia: number;
  duplex: boolean;
  hwResolution: [number, number];
  insertSheet: number;
  jog: number;
  leadingEdge: number;
  mediaPosition: number;
  mediaWeight: number;
  numCopies: number;
  orientation: number;
  /** Page size in points (1/72 in). */
  pageSize: [number, number];
  tumble: boolean;
  width: number;
  height: number;
  bitsPerColor: number;
  bitsPerPixel: number;
  bytesPerLine: number;
  colorOrder: number;
  colorSpace: number;
  numColors: number;
  totalPageCount: number;
  crossFeedTransform: number;
  feedTransform: number;
  imageBoxLeft: number;
  imageBoxTop: number;
  imageBoxRight: number;
  imageBoxBottom: number;
  alternatePrimary: number;
  printQuality: number;
  vendorIdentifier: number;
  renderingIntent: string;
  pageSizeName: string;
}

export interface PwgEncodeOptions {
  dpi: number;
  /** PWG media name, e.g. iso_a6_105x148mm (PageSizeName). */
  pageSizeName?: string;
  /** Page size in mm; defaults to the bitmap size at dpi. Converted to points. */
  pageSizeMm?: { width: number; height: number };
  mediaType?: string;
  /** IPP print-content-optimize value, e.g. "text-and-graphics". */
  printContentOptimize?: string;
  /** IPP print-quality enum (3 draft, 4 normal, 5 high); 0 = default. */
  printQuality?: number;
  renderingIntent?: string;
}

function writeString(dv: DataView, off: number, s: string): void {
  const bytes = new TextEncoder().encode(s);
  const n = Math.min(63, bytes.length);
  for (let i = 0; i < n; i++) dv.setUint8(off + i, bytes[i]!);
}

function readString(b: Uint8Array, off: number): string {
  let end = off;
  while (end < off + 64 && b[end] !== 0) end++;
  return new TextDecoder().decode(b.subarray(off, end));
}

// Byte offsets within the 1796-byte header (i.e. after the 4-byte sync word).
const O = {
  MediaClass: 0,
  MediaColor: 64,
  MediaType: 128,
  OutputType: 192,
  AdvanceDistance: 256,
  AdvanceMedia: 260,
  Collate: 264,
  CutMedia: 268,
  Duplex: 272,
  HWResolution: 276,
  ImagingBoundingBox: 284,
  InsertSheet: 300,
  Jog: 304,
  LeadingEdge: 308,
  Margins: 312,
  ManualFeed: 320,
  MediaPosition: 324,
  MediaWeight: 328,
  MirrorPrint: 332,
  NegativePrint: 336,
  NumCopies: 340,
  Orientation: 344,
  OutputFaceUp: 348,
  PageSize: 352,
  Separations: 360,
  TraySwitch: 364,
  Tumble: 368,
  cupsWidth: 372,
  cupsHeight: 376,
  cupsMediaType: 380,
  cupsBitsPerColor: 384,
  cupsBitsPerPixel: 388,
  cupsBytesPerLine: 392,
  cupsColorOrder: 396,
  cupsColorSpace: 400,
  cupsCompression: 404,
  cupsRowCount: 408,
  cupsRowFeed: 412,
  cupsRowStep: 416,
  cupsNumColors: 420,
  cupsBorderlessScalingFactor: 424,
  cupsPageSize: 428,
  cupsImagingBBox: 436,
  cupsInteger: 452, // 16 x u32
  cupsReal: 516, // 16 x f32
  cupsString: 580, // 16 x 64
  cupsMarkerType: 1604,
  cupsRenderingIntent: 1668,
  cupsPageSizeName: 1732,
} as const;
// sanity: cupsPageSizeName + 64 === 1796

/** Build one 1796-byte PWG page header. */
export function buildPwgHeader(h: Partial<PwgPageHeader> & Pick<PwgPageHeader, 'width' | 'height' | 'hwResolution'>): Uint8Array {
  const buf = new Uint8Array(PWG_HEADER_SIZE);
  const dv = new DataView(buf.buffer);
  const u32 = (off: number, v: number) => dv.setUint32(off, v >>> 0, false);
  writeString(dv, O.MediaClass, h.mediaClass ?? 'PwgRaster');
  writeString(dv, O.MediaColor, h.mediaColor ?? '');
  writeString(dv, O.MediaType, h.mediaType ?? '');
  writeString(dv, O.OutputType, h.printContentOptimize ?? '');
  u32(O.CutMedia, h.cutMedia ?? 0);
  u32(O.Duplex, h.duplex ? 1 : 0);
  u32(O.HWResolution, h.hwResolution[0]);
  u32(O.HWResolution + 4, h.hwResolution[1]);
  u32(O.InsertSheet, h.insertSheet ?? 0);
  u32(O.Jog, h.jog ?? 0);
  u32(O.LeadingEdge, h.leadingEdge ?? 0);
  u32(O.MediaPosition, h.mediaPosition ?? 0);
  u32(O.MediaWeight, h.mediaWeight ?? 0);
  u32(O.NumCopies, h.numCopies ?? 0);
  u32(O.Orientation, h.orientation ?? 0);
  const ps = h.pageSize ?? [
    Math.round((h.width / h.hwResolution[0]) * 72),
    Math.round((h.height / h.hwResolution[1]) * 72),
  ];
  u32(O.PageSize, ps[0]);
  u32(O.PageSize + 4, ps[1]);
  u32(O.Tumble, h.tumble ? 1 : 0);
  const bitsPerColor = h.bitsPerColor ?? 8;
  const bitsPerPixel = h.bitsPerPixel ?? 8;
  u32(O.cupsWidth, h.width);
  u32(O.cupsHeight, h.height);
  u32(O.cupsBitsPerColor, bitsPerColor);
  u32(O.cupsBitsPerPixel, bitsPerPixel);
  u32(O.cupsBytesPerLine, h.bytesPerLine ?? Math.ceil((h.width * bitsPerPixel) / 8));
  u32(O.cupsColorOrder, h.colorOrder ?? 0);
  u32(O.cupsColorSpace, h.colorSpace ?? PWG_COLORSPACE.sgray);
  u32(O.cupsNumColors, h.numColors ?? 1);
  // cupsInteger[]: PWG fields
  u32(O.cupsInteger + 0 * 4, h.totalPageCount ?? 0);
  u32(O.cupsInteger + 1 * 4, h.crossFeedTransform ?? 1);
  u32(O.cupsInteger + 2 * 4, h.feedTransform ?? 1);
  u32(O.cupsInteger + 3 * 4, h.imageBoxLeft ?? 0);
  u32(O.cupsInteger + 4 * 4, h.imageBoxTop ?? 0);
  u32(O.cupsInteger + 5 * 4, h.imageBoxRight ?? 0);
  u32(O.cupsInteger + 6 * 4, h.imageBoxBottom ?? 0);
  u32(O.cupsInteger + 7 * 4, h.alternatePrimary ?? 0x00ffffff);
  u32(O.cupsInteger + 8 * 4, h.printQuality ?? 0);
  u32(O.cupsInteger + 14 * 4, h.vendorIdentifier ?? 0);
  writeString(dv, O.cupsRenderingIntent, h.renderingIntent ?? '');
  writeString(dv, O.cupsPageSizeName, h.pageSizeName ?? '');
  return buf;
}

/** Parse a 1796-byte PWG page header. */
export function parsePwgHeader(buf: Uint8Array, offset = 0): PwgPageHeader {
  if (buf.length < offset + PWG_HEADER_SIZE) throw new Error('PWG header truncated');
  const b = buf.subarray(offset, offset + PWG_HEADER_SIZE);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u = (off: number) => dv.getUint32(off, false);
  return {
    mediaClass: readString(b, O.MediaClass),
    mediaColor: readString(b, O.MediaColor),
    mediaType: readString(b, O.MediaType),
    printContentOptimize: readString(b, O.OutputType),
    cutMedia: u(O.CutMedia),
    duplex: u(O.Duplex) !== 0,
    hwResolution: [u(O.HWResolution), u(O.HWResolution + 4)],
    insertSheet: u(O.InsertSheet),
    jog: u(O.Jog),
    leadingEdge: u(O.LeadingEdge),
    mediaPosition: u(O.MediaPosition),
    mediaWeight: u(O.MediaWeight),
    numCopies: u(O.NumCopies),
    orientation: u(O.Orientation),
    pageSize: [u(O.PageSize), u(O.PageSize + 4)],
    tumble: u(O.Tumble) !== 0,
    width: u(O.cupsWidth),
    height: u(O.cupsHeight),
    bitsPerColor: u(O.cupsBitsPerColor),
    bitsPerPixel: u(O.cupsBitsPerPixel),
    bytesPerLine: u(O.cupsBytesPerLine),
    colorOrder: u(O.cupsColorOrder),
    colorSpace: u(O.cupsColorSpace),
    numColors: u(O.cupsNumColors),
    totalPageCount: u(O.cupsInteger),
    crossFeedTransform: u(O.cupsInteger + 4),
    feedTransform: u(O.cupsInteger + 8),
    imageBoxLeft: u(O.cupsInteger + 12),
    imageBoxTop: u(O.cupsInteger + 16),
    imageBoxRight: u(O.cupsInteger + 20),
    imageBoxBottom: u(O.cupsInteger + 24),
    alternatePrimary: u(O.cupsInteger + 28),
    printQuality: u(O.cupsInteger + 32),
    vendorIdentifier: u(O.cupsInteger + 56),
    renderingIntent: readString(b, O.cupsRenderingIntent),
    pageSizeName: readString(b, O.cupsPageSizeName),
  };
}

/** Encode gray pages as a PWG Raster stream (sgray_8). */
export function encodePwgRaster(pages: GrayBitmap[], opts: PwgEncodeOptions): Uint8Array {
  if (pages.length === 0) throw new Error('encodePwgRaster: no pages');
  const out = new ByteWriter(1 << 18);
  for (let i = 0; i < 4; i++) out.u8(PWG_SYNC.charCodeAt(i));
  for (const p of pages) {
    const pageSize: [number, number] = opts.pageSizeMm
      ? [Math.round((opts.pageSizeMm.width / 25.4) * 72), Math.round((opts.pageSizeMm.height / 25.4) * 72)]
      : [Math.round((p.width / opts.dpi) * 72), Math.round((p.height / opts.dpi) * 72)];
    const header = buildPwgHeader({
      width: p.width,
      height: p.height,
      hwResolution: [opts.dpi, opts.dpi],
      pageSize,
      mediaType: opts.mediaType ?? '',
      printContentOptimize: opts.printContentOptimize ?? '',
      printQuality: opts.printQuality ?? 0,
      totalPageCount: pages.length,
      imageBoxLeft: 0,
      imageBoxTop: 0,
      imageBoxRight: p.width,
      imageBoxBottom: p.height,
      renderingIntent: opts.renderingIntent ?? '',
      pageSizeName: opts.pageSizeName ?? '',
      colorSpace: PWG_COLORSPACE.sgray,
      bitsPerColor: 8,
      bitsPerPixel: 8,
      numColors: 1,
    });
    out.bytes(header);
    encodeRasterPixels(out, p.data, p.width, p.height, 1);
  }
  return out.result();
}

export interface DecodedPwgPage {
  header: PwgPageHeader;
  /** Gray bitmap (sRGB pages are converted to gray). */
  bitmap: GrayBitmap;
}

/** Decode a PWG Raster stream (8-bit sgray / black / srgb). */
export function decodePwgRaster(bytes: Uint8Array): DecodedPwgPage[] {
  const sync = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (sync !== PWG_SYNC) throw new Error(`not a PWG raster stream (sync "${sync}")`);
  const pages: DecodedPwgPage[] = [];
  let off = 4;
  while (off < bytes.length) {
    const header = parsePwgHeader(bytes, off);
    off += PWG_HEADER_SIZE;
    if (header.bitsPerColor !== 8) throw new Error(`unsupported bitsPerColor ${header.bitsPerColor}`);
    const bpp = header.bitsPerPixel / 8;
    if (bpp !== 1 && bpp !== 3) throw new Error(`unsupported bitsPerPixel ${header.bitsPerPixel}`);
    if (!header.width || !header.height) throw new Error('PWG page has zero size');
    // "black" (3) is 0 = white; sgray (18) 255 = white
    const white = header.colorSpace === PWG_COLORSPACE.black ? 0 : 0xff;
    const { data, end } = decodeRasterPixels(bytes, off, header.width, header.height, bpp, white);
    off = end;
    let gray: Uint8Array;
    if (bpp === 1) {
      gray = header.colorSpace === PWG_COLORSPACE.black ? data.map((v) => 255 - v) : data;
    } else {
      gray = new Uint8Array(header.width * header.height);
      for (let i = 0, j = 0; i < gray.length; i++, j += 3)
        gray[i] = Math.round(0.2126 * data[j]! + 0.7152 * data[j + 1]! + 0.0722 * data[j + 2]!);
    }
    pages.push({ header, bitmap: { width: header.width, height: header.height, data: gray } });
  }
  return pages;
}
