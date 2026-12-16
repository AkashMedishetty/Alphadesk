/**
 * 8-bit grayscale bitmaps. 0 = black, 255 = white (sGray / "white is 255" like PWG `sgray_8`).
 * Pure TypeScript, no DOM, no Node APIs.
 */

export interface GrayBitmap {
  width: number;
  height: number;
  /** Row-major, `width * height` bytes, 0 = black, 255 = white. */
  data: Uint8Array;
}

export const WHITE = 255;
export const BLACK = 0;

export function createBitmap(width: number, height: number, fill = WHITE): GrayBitmap {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`invalid bitmap size ${width}x${height}`);
  }
  const data = new Uint8Array(width * height);
  if (fill !== 0) data.fill(fill);
  return { width, height, data };
}

export function cloneBitmap(b: GrayBitmap): GrayBitmap {
  return { width: b.width, height: b.height, data: b.data.slice() };
}

/** Integer-pixel rectangle used for clipping. Half-open: [x0, x1) × [y0, y1). */
export interface PixelRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function fullRect(b: GrayBitmap): PixelRect {
  return { x0: 0, y0: 0, x1: b.width, y1: b.height };
}

export function intersectRect(a: PixelRect, b: PixelRect): PixelRect {
  return {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  };
}

function clampClip(b: GrayBitmap, clip?: PixelRect): PixelRect {
  const r = clip ? intersectRect(clip, fullRect(b)) : fullRect(b);
  return {
    x0: Math.max(0, Math.ceil(r.x0)),
    y0: Math.max(0, Math.ceil(r.y0)),
    x1: Math.min(b.width, Math.floor(r.x1)),
    y1: Math.min(b.height, Math.floor(r.y1)),
  };
}

/**
 * Fill an axis-aligned rectangle given in (fractional) pixel coordinates with anti-aliased edges.
 * `value` is the gray level to paint (0 black … 255 white).
 */
export function fillRect(
  b: GrayBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  value = BLACK,
  clip?: PixelRect,
): void {
  if (w <= 0 || h <= 0) return;
  const c = clampClip(b, clip);
  const fx0 = Math.max(x, c.x0);
  const fy0 = Math.max(y, c.y0);
  const fx1 = Math.min(x + w, c.x1);
  const fy1 = Math.min(y + h, c.y1);
  if (fx1 <= fx0 || fy1 <= fy0) return;
  const ix0 = Math.floor(fx0);
  const iy0 = Math.floor(fy0);
  const ix1 = Math.ceil(fx1);
  const iy1 = Math.ceil(fy1);
  const { data, width } = b;
  for (let py = iy0; py < iy1; py++) {
    const cy = Math.min(py + 1, fy1) - Math.max(py, fy0);
    if (cy <= 0) continue;
    const row = py * width;
    for (let px = ix0; px < ix1; px++) {
      const cx = Math.min(px + 1, fx1) - Math.max(px, fx0);
      const cov = cx * cy;
      if (cov <= 0) continue;
      const i = row + px;
      if (cov >= 0.999) data[i] = value;
      else data[i] = Math.round(data[i]! * (1 - cov) + value * cov);
    }
  }
}

/** Thin line (hairline) helpers. `thickness` in pixels; anti-aliased. */
export function hline(b: GrayBitmap, x0: number, x1: number, y: number, thickness = 1, value = BLACK, clip?: PixelRect): void {
  fillRect(b, Math.min(x0, x1), y - thickness / 2, Math.abs(x1 - x0), thickness, value, clip);
}

export function vline(b: GrayBitmap, x: number, y0: number, y1: number, thickness = 1, value = BLACK, clip?: PixelRect): void {
  fillRect(b, x - thickness / 2, Math.min(y0, y1), thickness, Math.abs(y1 - y0), value, clip);
}

/** Dashed horizontal / vertical guide line (used for fold lines). */
export function dashedLine(
  b: GrayBitmap,
  orientation: 'h' | 'v',
  at: number,
  from: number,
  to: number,
  dash: number,
  gap: number,
  thickness = 1,
  value = BLACK,
  clip?: PixelRect,
): void {
  for (let p = from; p < to; p += dash + gap) {
    const end = Math.min(p + dash, to);
    if (orientation === 'h') hline(b, p, end, at, thickness, value, clip);
    else vline(b, at, p, end, thickness, value, clip);
  }
}

/**
 * Crop marks around a rectangle (pixel coords). Marks sit outside the rect, starting `offset` px away
 * from the corner and extending `length` px.
 */
export function cropMarks(
  b: GrayBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  length: number,
  offset: number,
  thickness = 1,
  clip?: PixelRect,
): void {
  const xs = [x, x + w];
  const ys = [y, y + h];
  for (const cx of xs) {
    for (const cy of ys) {
      const dx = cx === x ? -1 : 1;
      const dy = cy === y ? -1 : 1;
      // horizontal mark (extends sideways from the vertical cut line)
      const hx0 = cx + dx * offset;
      const hx1 = cx + dx * (offset + length);
      hline(b, Math.min(hx0, hx1), Math.max(hx0, hx1), cy, thickness, BLACK, clip);
      const vy0 = cy + dy * offset;
      const vy1 = cy + dy * (offset + length);
      vline(b, cx, Math.min(vy0, vy1), Math.max(vy0, vy1), thickness, BLACK, clip);
    }
  }
}

/** Invert gray levels inside a pixel rect (integer coordinates). */
export function invertRect(b: GrayBitmap, r: PixelRect): void {
  const c = clampClip(b, r);
  for (let y = c.y0; y < c.y1; y++) {
    const row = y * b.width;
    for (let x = c.x0; x < c.x1; x++) b.data[row + x] = 255 - b.data[row + x]!;
  }
}

/** Return a new bitmap rotated by 180 degrees. */
export function rotate180(b: GrayBitmap): GrayBitmap {
  const out = new Uint8Array(b.data.length);
  const n = b.data.length;
  for (let i = 0; i < n; i++) out[i] = b.data[n - 1 - i]!;
  return { width: b.width, height: b.height, data: out };
}

/** Return a new bitmap rotated 90 degrees clockwise. */
export function rotate90(b: GrayBitmap): GrayBitmap {
  const { width: w, height: h, data } = b;
  const out = new Uint8Array(w * h);
  // new width = h, new height = w. dest(x', y') = src(y', h-1-x')
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const dx = h - 1 - y;
    for (let x = 0; x < w; x++) out[x * h + dx] = data[row + x]!;
  }
  return { width: h, height: w, data: out };
}

/** Copy `src` into `dst` at integer position (dx, dy), 1:1, optionally clipped. Plain copy (no blending). */
export function copyInto(dst: GrayBitmap, src: GrayBitmap, dx: number, dy: number, clip?: PixelRect): void {
  const c = clampClip(dst, clip);
  const x0 = Math.max(c.x0, dx);
  const y0 = Math.max(c.y0, dy);
  const x1 = Math.min(c.x1, dx + src.width);
  const y1 = Math.min(c.y1, dy + src.height);
  if (x1 <= x0 || y1 <= y0) return;
  for (let y = y0; y < y1; y++) {
    const so = (y - dy) * src.width + (x0 - dx);
    dst.data.set(src.data.subarray(so, so + (x1 - x0)), y * dst.width + x0);
  }
}

/**
 * Multiply-composite `src` into `dst` (darken: result = dst * src / 255) — white is transparent.
 * Used to place rendered faces/logos without erasing what is underneath.
 */
export function multiplyInto(dst: GrayBitmap, src: GrayBitmap, dx: number, dy: number, clip?: PixelRect): void {
  const c = clampClip(dst, clip);
  const x0 = Math.max(c.x0, dx);
  const y0 = Math.max(c.y0, dy);
  const x1 = Math.min(c.x1, dx + src.width);
  const y1 = Math.min(c.y1, dy + src.height);
  for (let y = y0; y < y1; y++) {
    let si = (y - dy) * src.width + (x0 - dx);
    let di = y * dst.width + x0;
    for (let x = x0; x < x1; x++, si++, di++) {
      const s = src.data[si]!;
      if (s === 255) continue;
      dst.data[di] = s === 0 ? 0 : ((dst.data[di]! * s + 127) / 255) | 0;
    }
  }
}

/**
 * Scale `src` to `dw × dh` pixels. Downscaling uses box (area) averaging, upscaling uses bilinear
 * interpolation — both give clean results for logos.
 */
export function scaleBitmap(src: GrayBitmap, dw: number, dh: number): GrayBitmap {
  dw = Math.max(1, Math.round(dw));
  dh = Math.max(1, Math.round(dh));
  const out = createBitmap(dw, dh);
  const sx = src.width / dw;
  const sy = src.height / dh;
  if (sx >= 1 && sy >= 1) {
    // area average
    for (let y = 0; y < dh; y++) {
      const fy0 = y * sy;
      const fy1 = fy0 + sy;
      for (let x = 0; x < dw; x++) {
        const fx0 = x * sx;
        const fx1 = fx0 + sx;
        let sum = 0;
        let area = 0;
        for (let yy = Math.floor(fy0); yy < Math.ceil(fy1) && yy < src.height; yy++) {
          const wy = Math.min(yy + 1, fy1) - Math.max(yy, fy0);
          const row = yy * src.width;
          for (let xx = Math.floor(fx0); xx < Math.ceil(fx1) && xx < src.width; xx++) {
            const wx = Math.min(xx + 1, fx1) - Math.max(xx, fx0);
            const wgt = wx * wy;
            sum += src.data[row + xx]! * wgt;
            area += wgt;
          }
        }
        out.data[y * dw + x] = area > 0 ? Math.round(sum / area) : 255;
      }
    }
    return out;
  }
  // bilinear
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const tx = fx - x0;
      const a = src.data[y0 * src.width + x0]!;
      const b2 = src.data[y0 * src.width + x1]!;
      const c = src.data[y1 * src.width + x0]!;
      const d = src.data[y1 * src.width + x1]!;
      const top = a + (b2 - a) * tx;
      const bot = c + (d - c) * tx;
      out.data[y * dw + x] = Math.round(top + (bot - top) * ty);
    }
  }
  return out;
}

/**
 * Convert RGBA pixels (e.g. from a canvas `ImageData` or a decoded PNG) to gray, compositing
 * alpha over white. Uses Rec. 709 luma.
 */
export function rgbaToGray(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): GrayBitmap {
  const out = createBitmap(width, height);
  const n = width * height;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = rgba[j + 3]! / 255;
    const l = 0.2126 * rgba[j]! + 0.7152 * rgba[j + 1]! + 0.0722 * rgba[j + 2]!;
    out.data[i] = Math.round(l * a + 255 * (1 - a));
  }
  return out;
}

/** Expand gray to RGBA (for canvas `putImageData` previews in the browser). */
export function grayToRgba(b: GrayBitmap): Uint8ClampedArray {
  const out = new Uint8ClampedArray(b.width * b.height * 4);
  for (let i = 0, j = 0; i < b.data.length; i++, j += 4) {
    const v = b.data[i]!;
    out[j] = v;
    out[j + 1] = v;
    out[j + 2] = v;
    out[j + 3] = 255;
  }
  return out;
}

/** Map gray levels with a contrast/threshold curve (useful to make faint logos print crisply). */
export function levels(b: GrayBitmap, black: number, white: number): GrayBitmap {
  const lut = new Uint8Array(256);
  const range = Math.max(1, white - black);
  for (let i = 0; i < 256; i++) lut[i] = Math.max(0, Math.min(255, Math.round(((i - black) / range) * 255)));
  const out = new Uint8Array(b.data.length);
  for (let i = 0; i < out.length; i++) out[i] = lut[b.data[i]!]!;
  return { width: b.width, height: b.height, data: out };
}

/** Extract a sub-rectangle. */
export function cropBitmap(b: GrayBitmap, x: number, y: number, w: number, h: number): GrayBitmap {
  const out = createBitmap(w, h);
  copyInto(out, b, -x, -y);
  return out;
}

/** Bounding box of non-white pixels (value < threshold), or null if blank. */
export function inkBounds(b: GrayBitmap, threshold = 250): PixelRect | null {
  let x0 = b.width;
  let y0 = b.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < b.height; y++) {
    const row = y * b.width;
    for (let x = 0; x < b.width; x++) {
      if (b.data[row + x]! < threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Fraction of pixels darker than `threshold` (toner-coverage estimate). */
export function inkCoverage(b: GrayBitmap): number {
  let sum = 0;
  for (let i = 0; i < b.data.length; i++) sum += 255 - b.data[i]!;
  return sum / (255 * b.data.length);
}

export function bitmapsEqual(a: GrayBitmap, b: GrayBitmap): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}
