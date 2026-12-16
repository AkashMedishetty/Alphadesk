/**
 * Scanline path rasterizer for GrayBitmap.
 *
 * - Paths: moveTo / lineTo / quadTo / cubicTo / close, in pixel coordinates (y down).
 * - Curves are flattened adaptively (tolerance in px).
 * - Fill rule: nonzero winding (default) or even-odd.
 * - Anti-aliasing: 4 sub-scanlines per pixel row (vertical supersampling) and exact horizontal
 *   span coverage (fractional span ends) — good quality at a fraction of the cost of 16x MSAA.
 *
 * Pure TypeScript, isomorphic.
 */
import { type GrayBitmap, type PixelRect, BLACK } from './bitmap.ts';

const SUBSAMPLES = 4;
const SUB_WEIGHT = 1 / SUBSAMPLES;

/** Growable list of line segments built from path commands. */
export class Path {
  /** Flat edge list: x0,y0,x1,y1 per segment. */
  private seg: Float64Array = new Float64Array(256);
  private n = 0;
  private sx = 0;
  private sy = 0;
  private cx = 0;
  private cy = 0;
  private open = false;
  /** Flattening tolerance in px (max distance between curve and chord). */
  tolerance: number;

  constructor(tolerance = 0.2) {
    this.tolerance = tolerance;
  }

  get segmentCount(): number {
    return this.n;
  }

  /** Read-only view of flattened segments [x0,y0,x1,y1,...]. */
  segments(): Float64Array {
    return this.seg.subarray(0, this.n * 4);
  }

  private push(x0: number, y0: number, x1: number, y1: number): void {
    if (y0 === y1) return; // horizontal edges never cross a scanline
    if ((this.n + 1) * 4 > this.seg.length) {
      const next = new Float64Array(this.seg.length * 2);
      next.set(this.seg);
      this.seg = next;
    }
    const o = this.n * 4;
    this.seg[o] = x0;
    this.seg[o + 1] = y0;
    this.seg[o + 2] = x1;
    this.seg[o + 3] = y1;
    this.n++;
  }

  moveTo(x: number, y: number): this {
    if (this.open) this.close();
    this.sx = this.cx = x;
    this.sy = this.cy = y;
    this.open = true;
    return this;
  }

  lineTo(x: number, y: number): this {
    if (!this.open) return this.moveTo(x, y);
    this.push(this.cx, this.cy, x, y);
    this.cx = x;
    this.cy = y;
    return this;
  }

  quadTo(x1: number, y1: number, x: number, y: number): this {
    if (!this.open) this.moveTo(this.cx, this.cy);
    const x0 = this.cx;
    const y0 = this.cy;
    const ddx = x0 - 2 * x1 + x;
    const ddy = y0 - 2 * y1 + y;
    const dd = Math.hypot(ddx, ddy);
    // max deviation of a quadratic from its chord-polyline with n segments ≈ dd / (4 n²)
    const steps = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(dd / (4 * this.tolerance)))));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const px = mt * mt * x0 + 2 * mt * t * x1 + t * t * x;
      const py = mt * mt * y0 + 2 * mt * t * y1 + t * t * y;
      this.push(this.cx, this.cy, px, py);
      this.cx = px;
      this.cy = py;
    }
    this.cx = x;
    this.cy = y;
    return this;
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    if (!this.open) this.moveTo(this.cx, this.cy);
    const x0 = this.cx;
    const y0 = this.cy;
    const d1 = Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2);
    const d2 = Math.hypot(x1 - 2 * x2 + x, y1 - 2 * y2 + y);
    const dd = Math.max(d1, d2);
    const steps = Math.min(96, Math.max(1, Math.ceil(Math.sqrt((3 * dd) / (4 * this.tolerance)))));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      const px = a * x0 + b * x1 + c * x2 + d * x;
      const py = a * y0 + b * y1 + c * y2 + d * y;
      this.push(this.cx, this.cy, px, py);
      this.cx = px;
      this.cy = py;
    }
    this.cx = x;
    this.cy = y;
    return this;
  }

  close(): this {
    if (this.open && (this.cx !== this.sx || this.cy !== this.sy)) this.push(this.cx, this.cy, this.sx, this.sy);
    this.cx = this.sx;
    this.cy = this.sy;
    this.open = false;
    return this;
  }

  rect(x: number, y: number, w: number, h: number): this {
    return this.moveTo(x, y).lineTo(x + w, y).lineTo(x + w, y + h).lineTo(x, y + h).close();
  }

  roundRect(x: number, y: number, w: number, h: number, r: number): this {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    if (r === 0) return this.rect(x, y, w, h);
    const k = 0.5522847498 * r;
    this.moveTo(x + r, y)
      .lineTo(x + w - r, y)
      .cubicTo(x + w - r + k, y, x + w, y + r - k, x + w, y + r)
      .lineTo(x + w, y + h - r)
      .cubicTo(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)
      .lineTo(x + r, y + h)
      .cubicTo(x + r - k, y + h, x, y + h - r + k, x, y + h - r)
      .lineTo(x, y + r)
      .cubicTo(x, y + r - k, x + r - k, y, x + r, y);
    return this.close();
  }

  /** Circle / ellipse. */
  ellipse(cx: number, cy: number, rx: number, ry: number): this {
    const kx = 0.5522847498 * rx;
    const ky = 0.5522847498 * ry;
    this.moveTo(cx + rx, cy)
      .cubicTo(cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry)
      .cubicTo(cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy)
      .cubicTo(cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry)
      .cubicTo(cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy);
    return this.close();
  }

  /** Bounding box of the flattened segments, or null if empty. */
  bounds(): { x0: number; y0: number; x1: number; y1: number } | null {
    if (this.n === 0) return null;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const s = this.seg;
    for (let i = 0; i < this.n * 4; i += 2) {
      const x = s[i]!;
      const y = s[i + 1]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }
}

/** Commands compatible with opentype.js `Path.commands`. */
export type PathCommand =
  | { type: 'M'; x: number; y: number }
  | { type: 'L'; x: number; y: number }
  | { type: 'Q'; x1: number; y1: number; x: number; y: number }
  | { type: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { type: 'Z' };

/** Append commands to `path` with an affine transform x' = x*sx + tx, y' = y*sy + ty. */
export function appendCommands(path: Path, cmds: readonly PathCommand[], sx: number, sy: number, tx: number, ty: number): void {
  for (const c of cmds) {
    switch (c.type) {
      case 'M':
        path.moveTo(c.x * sx + tx, c.y * sy + ty);
        break;
      case 'L':
        path.lineTo(c.x * sx + tx, c.y * sy + ty);
        break;
      case 'Q':
        path.quadTo(c.x1 * sx + tx, c.y1 * sy + ty, c.x * sx + tx, c.y * sy + ty);
        break;
      case 'C':
        path.cubicTo(c.x1 * sx + tx, c.y1 * sy + ty, c.x2 * sx + tx, c.y2 * sy + ty, c.x * sx + tx, c.y * sy + ty);
        break;
      case 'Z':
        path.close();
        break;
    }
  }
}

export interface FillOptions {
  /** Gray value to paint (0 = black, 255 = white). Default black. */
  value?: number;
  /** Clip rectangle in pixels. */
  clip?: PixelRect;
  fillRule?: 'nonzero' | 'evenodd';
}

// Scratch buffers reused across calls (single-threaded JS; safe).
let covBuf = new Float32Array(0);
let xsBuf = new Float64Array(64);
let dsBuf = new Int8Array(64);

/** Rasterize and composite `path` into `b`. */
export function fillPath(b: GrayBitmap, path: Path, opts: FillOptions = {}): void {
  const value = opts.value ?? BLACK;
  const evenOdd = opts.fillRule === 'evenodd';
  const n = path.segmentCount;
  if (n === 0) return;
  const segs = path.segments();

  const clipX0 = Math.max(0, opts.clip ? Math.ceil(opts.clip.x0) : 0);
  const clipY0 = Math.max(0, opts.clip ? Math.ceil(opts.clip.y0) : 0);
  const clipX1 = Math.min(b.width, opts.clip ? Math.floor(opts.clip.x1) : b.width);
  const clipY1 = Math.min(b.height, opts.clip ? Math.floor(opts.clip.y1) : b.height);
  if (clipX1 <= clipX0 || clipY1 <= clipY0) return;

  // Build edge table: ytop, ybot, x at ytop, dx/dy, dir.
  const eTop = new Float64Array(n);
  const eBot = new Float64Array(n);
  const eX = new Float64Array(n);
  const eSlope = new Float64Array(n);
  const eDir = new Int8Array(n);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    let x0 = segs[o]!;
    let y0 = segs[o + 1]!;
    let x1 = segs[o + 2]!;
    let y1 = segs[o + 3]!;
    let dir = 1;
    if (y0 > y1) {
      let t = x0;
      x0 = x1;
      x1 = t;
      t = y0;
      y0 = y1;
      y1 = t;
      dir = -1;
    }
    eTop[i] = y0;
    eBot[i] = y1;
    eX[i] = x0;
    eSlope[i] = (x1 - x0) / (y1 - y0);
    eDir[i] = dir;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
  }
  // sort edge indices by top
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, c) => eTop[a]! - eTop[c]!);

  const rowStart = Math.max(clipY0, Math.floor(minY));
  const rowEnd = Math.min(clipY1, Math.ceil(maxY));
  if (rowEnd <= rowStart) return;

  if (covBuf.length < b.width + 2) covBuf = new Float32Array(b.width + 2);
  const cov = covBuf;
  const active: number[] = [];
  let next = 0;
  const data = b.data;
  const W = b.width;

  for (let py = rowStart; py < rowEnd; py++) {
    let spanMin = Infinity;
    let spanMax = -Infinity;
    for (let s = 0; s < SUBSAMPLES; s++) {
      const sy = py + (s + 0.5) * SUB_WEIGHT;
      // add new edges
      while (next < n && eTop[order[next]!]! <= sy) {
        active.push(order[next]!);
        next++;
      }
      // remove finished edges and compute crossings
      let k = 0;
      let count = 0;
      for (let a = 0; a < active.length; a++) {
        const e = active[a]!;
        if (eBot[e]! <= sy) continue;
        active[k++] = e;
        if (eTop[e]! > sy) continue;
        if (count >= xsBuf.length) {
          const nx = new Float64Array(xsBuf.length * 2);
          nx.set(xsBuf);
          xsBuf = nx;
          const nd = new Int8Array(dsBuf.length * 2);
          nd.set(dsBuf);
          dsBuf = nd;
        }
        const x = eX[e]! + (sy - eTop[e]!) * eSlope[e]!;
        // insertion sort by x
        let j = count - 1;
        while (j >= 0 && xsBuf[j]! > x) {
          xsBuf[j + 1] = xsBuf[j]!;
          dsBuf[j + 1] = dsBuf[j]!;
          j--;
        }
        xsBuf[j + 1] = x;
        dsBuf[j + 1] = eDir[e]!;
        count++;
      }
      active.length = k;
      if (count < 2) continue;
      // walk crossings
      let wind = 0;
      let spanStart = 0;
      for (let c = 0; c < count; c++) {
        const before = evenOdd ? wind & 1 : wind;
        wind += evenOdd ? 1 : dsBuf[c]!;
        const after = evenOdd ? wind & 1 : wind;
        if (before === 0 && after !== 0) {
          spanStart = xsBuf[c]!;
        } else if (before !== 0 && after === 0) {
          let xa = spanStart;
          let xb = xsBuf[c]!;
          if (xa < clipX0) xa = clipX0;
          if (xb > clipX1) xb = clipX1;
          if (xb <= xa) continue;
          const ia = Math.floor(xa);
          const ib = Math.floor(xb);
          if (ia < spanMin) spanMin = ia;
          if (ib > spanMax) spanMax = ib;
          if (ia === ib) {
            cov[ia] = cov[ia]! + (xb - xa) * SUB_WEIGHT;
          } else {
            cov[ia] = cov[ia]! + (ia + 1 - xa) * SUB_WEIGHT;
            for (let i = ia + 1; i < ib; i++) cov[i] = cov[i]! + SUB_WEIGHT;
            if (ib < W) cov[ib] = cov[ib]! + (xb - ib) * SUB_WEIGHT;
          }
        }
      }
    }
    if (spanMax < spanMin) continue;
    // composite row
    const row = py * W;
    const end = Math.min(spanMax, W - 1);
    for (let x = Math.max(0, spanMin); x <= end; x++) {
      let c = cov[x]!;
      if (c <= 0) continue;
      cov[x] = 0;
      const i = row + x;
      if (c >= 0.999) data[i] = value;
      else {
        if (c > 1) c = 1;
        data[i] = (data[i]! + (value - data[i]!) * c + 0.5) | 0;
      }
    }
    if (spanMax >= W) cov[W] = 0;
  }
}
