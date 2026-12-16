/**
 * Minimal PNG encoder (8-bit grayscale) and decoder (8/16-bit gray, gray+alpha, RGB, RGBA, palette;
 * 1/2/4-bit gray & palette; non-interlaced) using fflate for zlib. Isomorphic.
 */
import { unzlibSync, zlibSync } from 'fflate';
import { type GrayBitmap, createBitmap } from './bitmap.ts';

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable: Uint32Array | null = null;
function crc32(buf: Uint8Array, start = 0, end = buf.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export interface PngEncodeOptions {
  /** zlib level 0-9 (default 6). */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  /** Physical resolution written to pHYs (dots per inch). */
  dpi?: number;
}

/** Encode a GrayBitmap as an 8-bit grayscale PNG (filter: Up, good for text/flat areas). */
export function encodePng(b: GrayBitmap, opts: PngEncodeOptions = {}): Uint8Array {
  const { width: w, height: h, data } = b;
  const raw = new Uint8Array((w + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w + 1);
    const row = y * w;
    if (y === 0) {
      raw[o] = 0;
      raw.set(data.subarray(row, row + w), o + 1);
    } else {
      raw[o] = 2; // Up
      const prev = row - w;
      for (let x = 0; x < w; x++) raw[o + 1 + x] = (data[row + x]! - data[prev + x]!) & 0xff;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const parts: Uint8Array[] = [new Uint8Array(SIG), chunk('IHDR', ihdr)];
  if (opts.dpi) {
    const ppm = Math.round(opts.dpi / 0.0254);
    const phys = new Uint8Array(9);
    const pv = new DataView(phys.buffer);
    pv.setUint32(0, ppm);
    pv.setUint32(4, ppm);
    phys[8] = 1;
    parts.push(chunk('pHYs', phys));
  }
  parts.push(chunk('IDAT', zlibSync(raw, { level: opts.level ?? 6 })));
  parts.push(chunk('IEND', new Uint8Array(0)));
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode a PNG into gray (alpha composited over white, Rec. 709 luma for colour). */
export function decodePng(bytes: Uint8Array): GrayBitmap {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('not a PNG');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let ctype = 0;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(bytes[off + 4]!, bytes[off + 5]!, bytes[off + 6]!, bytes[off + 7]!);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = dv.getUint32(off + 8);
      h = dv.getUint32(off + 12);
      depth = data[8]!;
      ctype = data[9]!;
      interlace = data[12]!;
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!w || !h) throw new Error('PNG: missing IHDR');
  if (interlace) throw new Error('PNG: interlaced images are not supported');
  let total = 0;
  for (const d of idat) total += d.length;
  const z = new Uint8Array(total);
  let p = 0;
  for (const d of idat) {
    z.set(d, p);
    p += d.length;
  }
  const raw = unzlibSync(z);
  const channels = ctype === 0 ? 1 : ctype === 2 ? 3 : ctype === 3 ? 1 : ctype === 4 ? 2 : ctype === 6 ? 4 : 0;
  if (!channels) throw new Error(`PNG: unsupported color type ${ctype}`);
  const bpp = Math.max(1, (channels * depth) >> 3); // bytes per pixel for filtering
  const stride = Math.ceil((w * channels * depth) / 8);
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const out = createBitmap(w, h);
  let rp = 0;
  const sample = (row: Uint8Array, idx: number): number => {
    // idx = sample index within row
    if (depth === 8) return row[idx]!;
    if (depth === 16) return row[idx * 2]!;
    const perByte = 8 / depth;
    const byte = row[Math.floor(idx / perByte)]!;
    const shift = 8 - depth * ((idx % perByte) + 1);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const scale = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0; y < h; y++) {
    const ft = raw[rp++]!;
    cur.set(raw.subarray(rp, rp + stride));
    rp += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      switch (ft) {
        case 1:
          cur[i] = (cur[i]! + a) & 0xff;
          break;
        case 2:
          cur[i] = (cur[i]! + b) & 0xff;
          break;
        case 3:
          cur[i] = (cur[i]! + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          cur[i] = (cur[i]! + paeth(a, b, c)) & 0xff;
          break;
      }
    }
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let r: number;
      let g: number;
      let bl: number;
      let al = 255;
      if (ctype === 3) {
        const idx = sample(cur, x);
        r = palette?.[idx * 3] ?? 0;
        g = palette?.[idx * 3 + 1] ?? 0;
        bl = palette?.[idx * 3 + 2] ?? 0;
        if (trns && idx < trns.length) al = trns[idx]!;
      } else if (ctype === 0 || ctype === 4) {
        const v = sample(cur, x * channels) * scale;
        r = g = bl = v;
        if (ctype === 4) al = sample(cur, x * channels + 1);
      } else {
        r = sample(cur, x * channels);
        g = sample(cur, x * channels + 1);
        bl = sample(cur, x * channels + 2);
        if (ctype === 6) al = sample(cur, x * channels + 3);
      }
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      const af = al / 255;
      out.data[row + x] = Math.round(l * af + 255 * (1 - af));
    }
    prev.set(cur);
  }
  return out;
}
