/**
 * Apple Raster (URF, image/urf) encoder/decoder.
 *
 * File: "UNIRAST\0" + u32 BE page count. Each page: 32-byte header
 *   [0] bits per pixel (8 = W8 gray, 24 = SRGB24)
 *   [1] colour space (0 = sGray, 1 = sRGB, 4 = DeviceW, 6 = CMYK… — as written by CUPS)
 *   [2] duplex (1 = simplex, 2 = short edge, 3 = long edge)
 *   [3] print quality (0 default, 3 draft, 4 normal, 5 high)
 *   [4] media type, [5] input slot (0 = auto), [6..11] reserved
 *   [12..15] width, [16..19] height, [20..23] dpi (u32 BE), [24..31] reserved
 * followed by the same line/run compression as PWG (rle.ts). Isomorphic.
 */
import { type GrayBitmap } from './bitmap.ts';
import { ByteWriter, decodeRasterPixels, encodeRasterPixels } from './rle.ts';

export const URF_MAGIC = 'UNIRAST\0';
export const URF_PAGE_HEADER_SIZE = 32;
export const URF_COLORSPACE = { sgray: 0, srgb: 1, cielab: 2, adobergb: 3, w: 4, rgb: 5, cmyk: 6 } as const;

export interface UrfPageHeader {
  bitsPerPixel: number;
  colorSpace: number;
  duplex: number;
  quality: number;
  mediaType: number;
  inputSlot: number;
  width: number;
  height: number;
  dpi: number;
}

export interface UrfEncodeOptions {
  dpi: number;
  /** 0 default, 3 draft, 4 normal, 5 high. */
  quality?: number;
  duplex?: 'simplex' | 'short-edge' | 'long-edge';
}

export function buildUrfPageHeader(h: Partial<UrfPageHeader> & Pick<UrfPageHeader, 'width' | 'height' | 'dpi'>): Uint8Array {
  const b = new Uint8Array(URF_PAGE_HEADER_SIZE);
  const dv = new DataView(b.buffer);
  b[0] = h.bitsPerPixel ?? 8;
  b[1] = h.colorSpace ?? URF_COLORSPACE.sgray;
  b[2] = h.duplex ?? 1;
  b[3] = h.quality ?? 0;
  b[4] = h.mediaType ?? 0;
  b[5] = h.inputSlot ?? 0;
  dv.setUint32(12, h.width);
  dv.setUint32(16, h.height);
  dv.setUint32(20, h.dpi);
  return b;
}

export function parseUrfPageHeader(buf: Uint8Array, off: number): UrfPageHeader {
  if (buf.length < off + URF_PAGE_HEADER_SIZE) throw new Error('URF page header truncated');
  const dv = new DataView(buf.buffer, buf.byteOffset + off, URF_PAGE_HEADER_SIZE);
  return {
    bitsPerPixel: buf[off]!,
    colorSpace: buf[off + 1]!,
    duplex: buf[off + 2]!,
    quality: buf[off + 3]!,
    mediaType: buf[off + 4]!,
    inputSlot: buf[off + 5]!,
    width: dv.getUint32(12),
    height: dv.getUint32(16),
    dpi: dv.getUint32(20),
  };
}

/** Encode gray pages as an Apple Raster (URF) stream, W8 / sGray. */
export function encodeUrf(pages: GrayBitmap[], opts: UrfEncodeOptions): Uint8Array {
  if (pages.length === 0) throw new Error('encodeUrf: no pages');
  const out = new ByteWriter(1 << 18);
  for (let i = 0; i < 8; i++) out.u8(URF_MAGIC.charCodeAt(i));
  out.u32(pages.length);
  const duplex = opts.duplex === 'short-edge' ? 2 : opts.duplex === 'long-edge' ? 3 : 1;
  for (const p of pages) {
    out.bytes(
      buildUrfPageHeader({
        bitsPerPixel: 8,
        colorSpace: URF_COLORSPACE.sgray,
        duplex,
        quality: opts.quality ?? 0,
        width: p.width,
        height: p.height,
        dpi: opts.dpi,
      }),
    );
    encodeRasterPixels(out, p.data, p.width, p.height, 1);
  }
  return out.result();
}

export interface DecodedUrfPage {
  header: UrfPageHeader;
  bitmap: GrayBitmap;
}

/** Decode a URF stream (8-bit gray or 24-bit RGB → gray). */
export function decodeUrf(bytes: Uint8Array): DecodedUrfPage[] {
  for (let i = 0; i < 8; i++) if (bytes[i] !== URF_MAGIC.charCodeAt(i)) throw new Error('not a URF stream');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint32(8);
  let off = 12;
  const pages: DecodedUrfPage[] = [];
  for (let p = 0; p < count; p++) {
    const header = parseUrfPageHeader(bytes, off);
    off += URF_PAGE_HEADER_SIZE;
    const bpp = header.bitsPerPixel / 8;
    if (bpp !== 1 && bpp !== 3 && bpp !== 4) throw new Error(`unsupported URF bpp ${header.bitsPerPixel}`);
    if (!header.width || !header.height) throw new Error('URF page has zero size');
    const { data, end } = decodeRasterPixels(bytes, off, header.width, header.height, bpp, 0xff);
    off = end;
    let gray: Uint8Array;
    if (bpp === 1) gray = data;
    else {
      gray = new Uint8Array(header.width * header.height);
      for (let i = 0, j = 0; i < gray.length; i++, j += bpp)
        gray[i] = Math.round(0.2126 * data[j]! + 0.7152 * data[j + 1]! + 0.0722 * data[j + 2]!);
    }
    pages.push({ header, bitmap: { width: header.width, height: header.height, data: gray } });
  }
  return pages;
}
