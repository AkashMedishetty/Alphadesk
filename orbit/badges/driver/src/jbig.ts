/**
 * JBIG1 (ITU-T T.82) bi-level image coding — the subset needed for the Pantum GDI stream:
 * sequential, single resolution layer (D = 0), one bit plane, no adaptive-template moves (MX = 0),
 * two- or three-line template, optional typical prediction (TPBON).
 *
 * Bitmaps are packed 1 bit per pixel, MSB first, rows padded to whole bytes, 1 = black.
 * Written from the T.82 standard; verified byte-for-byte against `pbmtojbg` output in tests.
 */

import { ByteSink, MARKER_ESC, MARKER_SDNORM, MARKER_SDRST, QmDecoder, QmEncoder } from './qm.ts';

/** BIH "options" flags (T.82 6.2.3). */
export const JBG_LRLTWO = 0x40;
export const JBG_VLENGTH = 0x20;
export const JBG_TPDON = 0x10;
export const JBG_TPBON = 0x08;
export const JBG_DPON = 0x04;
/** BIH "order" flags. */
export const JBG_HITOLO = 0x08;
export const JBG_SEQ = 0x04;
export const JBG_ILEAVE = 0x02;
export const JBG_SMID = 0x01;

/** Context used to code SLNTP (typical-prediction flag) for the two- and three-line templates. */
const TPB2CX = 0x195;
const TPB3CX = 0x0e5;

export interface PackedBitmap {
  width: number;
  height: number;
  /** bytes per row = ceil(width / 8) */
  stride: number;
  /** 1 = black, MSB first */
  data: Uint8Array;
}

export function createPacked(width: number, height: number): PackedBitmap {
  const stride = (width + 7) >> 3;
  return { width, height, stride, data: new Uint8Array(stride * height) };
}

export interface JbigOptions {
  /** two-line template (LRLTWO). Default true (what the Pantum stream uses). */
  twoLine?: boolean;
  /** typical prediction (TPBON). Default true. */
  typicalPrediction?: boolean;
  /** rows per stripe (L0); default = whole image in one stripe. */
  stripeRows?: number;
}

function ctxTwoLine(h1: number, h2: number): number {
  // h1: current line, bit 8 = pixel being coded, bit 9 = x-1 ...
  // h2: previous line, bit 16 = column x
  return ((h2 >>> 10) & 0x3f0) | ((h1 >>> 9) & 0x00f);
}
function ctxThreeLine(h1: number, h2: number, h3: number): number {
  return ((h3 >>> 8) & 0x380) | ((h2 >>> 12) & 0x07c) | ((h1 >>> 9) & 0x003);
}

/**
 * Encodes the stripe data entities (SDEs) of one image: for each stripe, the PSCD followed by
 * ESC SDNORM. Returned bytes are what follows the 20-byte BIH in a BIE.
 */
export function encodeJbigStripes(img: PackedBitmap, opts: JbigOptions = {}): Uint8Array {
  const twoLine = opts.twoLine ?? true;
  const tpbon = opts.typicalPrediction ?? true;
  const l0 = Math.max(1, opts.stripeRows ?? img.height);
  const { stride, data, width, height } = img;
  const out = new ByteSink(Math.max(256, (stride * height) >> 4));
  const tpbCx = twoLine ? TPB2CX : TPB3CX;
  let enc = new QmEncoder(out);
  let ltpOld = 0;
  for (let y0 = 0; y0 < height; y0 += l0) {
    if (y0 > 0) {
      // SDNORM: new coder registers, probability states carry over
      const st = enc.st;
      enc = new QmEncoder(out);
      enc.st.set(st);
    }
    const y1 = Math.min(height, y0 + l0);
    for (let y = y0; y < y1; y++) {
      const row = y * stride;
      if (tpbon) {
        let ltp = 1;
        if (y > 0) {
          const prev = row - stride;
          for (let i = 0; i < stride; i++) {
            if (data[row + i] !== data[prev + i]) {
              ltp = 0;
              break;
            }
          }
        } else {
          for (let i = 0; i < stride; i++) {
            if (data[row + i] !== 0) {
              ltp = 0;
              break;
            }
          }
        }
        enc.encode(tpbCx, ltp === ltpOld ? 1 : 0);
        ltpOld = ltp;
        if (ltp) continue;
      }
      const p1 = y > 0 ? row - stride : -1;
      const p2 = y > 1 ? row - 2 * stride : -1;
      let h1 = 0;
      let h2 = p1 >= 0 ? data[p1]! << 8 : 0;
      let h3 = p2 >= 0 ? data[p2]! << 8 : 0;
      for (let j = 0, bi = 0; j < width; bi++) {
        h1 |= data[row + bi]!;
        if (bi + 1 < stride) {
          if (p1 >= 0) h2 |= data[p1 + bi + 1]!;
          if (p2 >= 0) h3 |= data[p2 + bi + 1]!;
        }
        do {
          h1 = (h1 << 1) & 0x7fffffff;
          h2 = (h2 << 1) & 0x7fffffff;
          if (twoLine) {
            enc.encode(ctxTwoLine(h1, h2), (h1 >>> 8) & 1);
          } else {
            h3 = (h3 << 1) & 0x7fffffff;
            enc.encode(ctxThreeLine(h1, h2, h3), (h1 >>> 8) & 1);
          }
        } while (++j & 7 && j < width);
      }
    }
    enc.flush();
    out.removeTrailingZeros();
    out.push(MARKER_ESC);
    out.push(MARKER_SDNORM);
  }
  return out.bytes();
}

/** Decodes SDEs produced by {@link encodeJbigStripes} (or any T.82 encoder with the same options). */
export function decodeJbigStripes(
  bytes: Uint8Array,
  width: number,
  height: number,
  opts: JbigOptions = {},
): PackedBitmap {
  const twoLine = opts.twoLine ?? true;
  const tpbon = opts.typicalPrediction ?? true;
  const l0 = Math.max(1, opts.stripeRows ?? height);
  const img = createPacked(width, height);
  const { stride, data } = img;
  const tpbCx = twoLine ? TPB2CX : TPB3CX;
  let pos = 0;
  let st: Uint8Array | null = null;
  let ltpOld = 0;
  for (let y0 = 0; y0 < height; y0 += l0) {
    const dec = new QmDecoder(bytes, pos, bytes.length);
    if (st) dec.st.set(st);
    const y1 = Math.min(height, y0 + l0);
    for (let y = y0; y < y1; y++) {
      const row = y * stride;
      if (tpbon) {
        const slntp = dec.decode(tpbCx);
        const ltp = slntp ? ltpOld : 1 - ltpOld;
        ltpOld = ltp;
        if (ltp) {
          if (y > 0) data.copyWithin(row, row - stride, row);
          continue;
        }
      }
      const p1 = y > 0 ? row - stride : -1;
      const p2 = y > 1 ? row - 2 * stride : -1;
      let h1 = 0;
      let h2 = p1 >= 0 ? data[p1]! << 8 : 0;
      let h3 = p2 >= 0 ? data[p2]! << 8 : 0;
      for (let j = 0, bi = 0; j < width; bi++) {
        if (bi + 1 < stride) {
          if (p1 >= 0) h2 |= data[p1 + bi + 1]!;
          if (p2 >= 0) h3 |= data[p2 + bi + 1]!;
        }
        let byte = 0;
        let n = 0;
        do {
          h2 = (h2 << 1) & 0x7fffffff;
          let pix: number;
          if (twoLine) {
            // h1 holds already-decoded pixels with x-1 at bit 0 (shifted form of the encoder's h1 >> 8)
            pix = dec.decode(((h2 >>> 10) & 0x3f0) | (h1 & 0x00f));
          } else {
            h3 = (h3 << 1) & 0x7fffffff;
            pix = dec.decode(((h3 >>> 8) & 0x380) | ((h2 >>> 12) & 0x07c) | (h1 & 0x003));
          }
          h1 = ((h1 << 1) | pix) & 0x7fffffff;
          byte = (byte << 1) | pix;
          n++;
        } while (++j & 7 && j < width);
        data[row + bi] = byte << (8 - n);
      }
    }
    // skip to the marker that ends this SDE
    let p = dec.pos;
    while (p + 1 < bytes.length && !(bytes[p] === MARKER_ESC && bytes[p + 1] !== 0x00)) p++;
    if (p + 1 >= bytes.length) throw new Error('JBIG: missing stripe terminator');
    const marker = bytes[p + 1];
    if (marker !== MARKER_SDNORM && marker !== MARKER_SDRST) throw new Error(`JBIG: unexpected marker 0x${marker!.toString(16)}`);
    pos = p + 2;
    st = marker === MARKER_SDRST ? null : dec.st;
    if (marker === MARKER_SDRST) ltpOld = 0;
  }
  return img;
}

/** 20-byte big-endian BIH as in a standard .jbg file (for interop/debugging with jbig tools). */
export function makeBih(width: number, height: number, l0: number, options: number, order = JBG_ILEAVE | JBG_SMID, mx = 0): Uint8Array {
  const b = new Uint8Array(20);
  const v = new DataView(b.buffer);
  b[0] = 0; // DL
  b[1] = 0; // D
  b[2] = 1; // P
  b[3] = 0;
  v.setUint32(4, width);
  v.setUint32(8, height);
  v.setUint32(12, l0);
  b[16] = mx;
  b[17] = 0; // MY
  b[18] = order;
  b[19] = options;
  return b;
}
