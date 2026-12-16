/**
 * The PackBits-like run-length scheme shared by PWG Raster (PWG 5102.4 §4.3.3) and Apple Raster (URF):
 *
 *   line-repeat byte  (n → line occurs n+1 times, 0…255)
 *   then runs until the line is complete:
 *     0…127   → the next pixel is repeated n+1 times
 *     129…255 → 257-n literal pixels follow
 *     128     → (decoder only) fill the rest of the line with white
 *
 * Pixels are `bytesPerPixel` wide (1 for 8-bit gray, 3 for 24-bit RGB). Isomorphic.
 */

/** Growable byte buffer. */
export class ByteWriter {
  buf: Uint8Array;
  len = 0;
  constructor(initial = 1 << 16) {
    this.buf = new Uint8Array(initial);
  }
  ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let n = this.buf.length * 2;
    while (n < this.len + extra) n *= 2;
    const nb = new Uint8Array(n);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  }
  u8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }
  u16(v: number): void {
    this.ensure(2);
    this.buf[this.len++] = (v >>> 8) & 0xff;
    this.buf[this.len++] = v & 0xff;
  }
  u32(v: number): void {
    this.ensure(4);
    this.buf[this.len++] = (v >>> 24) & 0xff;
    this.buf[this.len++] = (v >>> 16) & 0xff;
    this.buf[this.len++] = (v >>> 8) & 0xff;
    this.buf[this.len++] = v & 0xff;
  }
  bytes(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function linesEqual(data: Uint8Array, a: number, b: number, stride: number): boolean {
  for (let i = 0; i < stride; i++) if (data[a + i] !== data[b + i]) return false;
  return true;
}

function pixEq(data: Uint8Array, a: number, b: number, bpp: number): boolean {
  if (bpp === 1) return data[a] === data[b];
  for (let i = 0; i < bpp; i++) if (data[a + i] !== data[b + i]) return false;
  return true;
}

/**
 * Compress one page of raw pixels (`height` lines of `width*bpp` bytes) and append to `out`.
 */
export function encodeRasterPixels(out: ByteWriter, data: Uint8Array, width: number, height: number, bpp: number): void {
  const stride = width * bpp;
  if (data.length < stride * height) throw new RangeError('raster data shorter than width*height*bpp');
  let y = 0;
  while (y < height) {
    const lineOff = y * stride;
    let rep = 1;
    while (rep < 256 && y + rep < height && linesEqual(data, lineOff, (y + rep) * stride, stride)) rep++;
    out.ensure(1 + stride + Math.ceil(width / 128) + 2);
    out.u8(rep - 1);
    let x = 0;
    while (x < width) {
      const p = lineOff + x * bpp;
      // run of identical pixels?
      let r = 1;
      while (x + r < width && r < 128 && pixEq(data, p, p + r * bpp, bpp)) r++;
      if (r >= 2) {
        out.u8(r - 1);
        for (let i = 0; i < bpp; i++) out.u8(data[p + i]!);
        x += r;
        continue;
      }
      // literal run: until two equal neighbours start or 128 pixels
      let l = 1;
      while (x + l < width && l < 128) {
        const q = lineOff + (x + l) * bpp;
        if (x + l + 1 < width && pixEq(data, q, q + bpp, bpp)) break;
        l++;
      }
      if (l === 1) {
        out.u8(0); // single pixel encoded as a repeat of 1
        for (let i = 0; i < bpp; i++) out.u8(data[p + i]!);
      } else {
        out.u8(257 - l);
        out.bytes(data.subarray(p, p + l * bpp));
      }
      x += l;
    }
    y += rep;
  }
}

/**
 * Decompress one page. Returns the raw pixels and the offset just past the page's data.
 * `white` is the byte used for code 128 (fill rest of line).
 */
export function decodeRasterPixels(
  src: Uint8Array,
  offset: number,
  width: number,
  height: number,
  bpp: number,
  white = 0xff,
): { data: Uint8Array; end: number } {
  const stride = width * bpp;
  const out = new Uint8Array(stride * height);
  let o = offset;
  let y = 0;
  const line = new Uint8Array(stride);
  while (y < height) {
    if (o >= src.length) throw new Error(`raster truncated at line ${y}/${height}`);
    const rep = src[o++]! + 1;
    let x = 0; // in bytes
    while (x < stride) {
      if (o >= src.length) throw new Error(`raster truncated inside line ${y}`);
      const c = src[o++]!;
      if (c === 128) {
        line.fill(white, x);
        x = stride;
      } else if (c < 128) {
        const n = (c + 1) * bpp;
        if (x + n > stride) throw new Error(`raster run overflows line ${y}`);
        if (o + bpp > src.length) throw new Error('raster truncated in run');
        if (bpp === 1) {
          line.fill(src[o]!, x, x + n);
        } else {
          for (let k = 0; k < c + 1; k++) for (let i = 0; i < bpp; i++) line[x + k * bpp + i] = src[o + i]!;
        }
        o += bpp;
        x += n;
      } else {
        const n = (257 - c) * bpp;
        if (x + n > stride) throw new Error(`raster literal overflows line ${y}`);
        if (o + n > src.length) throw new Error('raster truncated in literal');
        line.set(src.subarray(o, o + n), x);
        o += n;
        x += n;
      }
    }
    for (let r = 0; r < rep && y < height; r++, y++) out.set(line, y * stride);
  }
  return { data: out, end: o };
}
