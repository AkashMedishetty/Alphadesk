import { describe, expect, it } from 'vitest';
import {
  createBitmap,
  fillRect,
  rotate180,
  rotate90,
  scaleBitmap,
  multiplyInto,
  rgbaToGray,
  inkBounds,
  cropMarks,
  copyInto,
  bitmapsEqual,
} from '../src/bitmap.ts';
import { Path, fillPath } from '../src/raster.ts';

const ink = (b: { data: Uint8Array }) => {
  let s = 0;
  for (const v of b.data) s += (255 - v) / 255;
  return s;
};

describe('rasterizer', () => {
  it('fills an integer rect exactly', () => {
    const b = createBitmap(20, 20);
    fillPath(b, new Path().rect(2, 3, 10, 5));
    expect(ink(b)).toBeCloseTo(50, 5);
    expect(b.data[3 * 20 + 2]).toBe(0);
    expect(b.data[2 * 20 + 2]).toBe(255);
    expect(inkBounds(b)).toEqual({ x0: 2, y0: 3, x1: 12, y1: 8 });
  });

  it('anti-aliases fractional edges (coverage ≈ area)', () => {
    const b = createBitmap(20, 20);
    fillPath(b, new Path().rect(2.5, 3.25, 10, 5));
    expect(ink(b)).toBeCloseTo(50, 0);
    // half-covered column at x=2
    expect(b.data[5 * 20 + 2]).toBeGreaterThan(100);
    expect(b.data[5 * 20 + 2]).toBeLessThan(160);
  });

  it('circle area matches πr²', () => {
    const b = createBitmap(200, 200);
    fillPath(b, new Path(0.1).ellipse(100, 100, 80, 80));
    expect(Math.abs(ink(b) - Math.PI * 80 * 80) / (Math.PI * 80 * 80)).toBeLessThan(0.005);
  });

  it('nonzero winding fills overlapping same-direction contours; even-odd makes holes', () => {
    const p = () => new Path().rect(0, 0, 10, 10).rect(2, 2, 6, 6);
    const a = createBitmap(10, 10);
    fillPath(a, p());
    expect(ink(a)).toBeCloseTo(100, 5);
    const c = createBitmap(10, 10);
    fillPath(c, p(), { fillRule: 'evenodd' });
    expect(ink(c)).toBeCloseTo(64, 5);
    // reversed inner contour → hole under nonzero
    const d = createBitmap(10, 10);
    const q = new Path().rect(0, 0, 10, 10);
    q.moveTo(2, 2).lineTo(2, 8).lineTo(8, 8).lineTo(8, 2).close();
    fillPath(d, q);
    expect(ink(d)).toBeCloseTo(64, 5);
  });

  it('quadratic and cubic curves stay within tolerance', () => {
    const b = createBitmap(100, 100);
    // a half-disc approximated by a cubic arc pair
    fillPath(b, new Path(0.05).moveTo(10, 50).cubicTo(10, 10, 90, 10, 90, 50).quadTo(50, 90, 10, 50).close());
    const bounds = inkBounds(b)!;
    expect(bounds.y0).toBeGreaterThanOrEqual(19);
    expect(bounds.y0).toBeLessThanOrEqual(21);
    expect(bounds.y1).toBeGreaterThanOrEqual(69);
    expect(bounds.y1).toBeLessThanOrEqual(71);
  });

  it('respects clip rects and paints white for inverted text', () => {
    const b = createBitmap(20, 20, 0);
    fillPath(b, new Path().rect(0, 0, 20, 20), { value: 255, clip: { x0: 5, y0: 5, x1: 10, y1: 10 } });
    expect(ink(b)).toBeCloseTo(400 - 25, 5);
  });

  it('ignores paths entirely outside the bitmap', () => {
    const b = createBitmap(10, 10);
    fillPath(b, new Path().rect(-50, -50, 10, 10));
    fillPath(b, new Path().rect(30, 30, 10, 10));
    expect(ink(b)).toBe(0);
  });
});

describe('bitmap ops', () => {
  it('fillRect AA edges and clip', () => {
    const b = createBitmap(10, 10);
    fillRect(b, 1.5, 1, 2, 1);
    expect(b.data[10 + 1]).toBe(128);
    expect(b.data[10 + 2]).toBe(0);
    expect(b.data[10 + 3]).toBe(128);
  });

  it('rotate180 twice is identity; rotate90 four times is identity', () => {
    const b = createBitmap(7, 3);
    for (let i = 0; i < b.data.length; i++) b.data[i] = i * 11;
    expect(bitmapsEqual(rotate180(rotate180(b)), b)).toBe(true);
    const r = rotate90(b);
    expect([r.width, r.height]).toEqual([3, 7]);
    // top-left of source goes to top-right after clockwise rotation
    expect(r.data[0 * 3 + 2]).toBe(b.data[0]);
    expect(bitmapsEqual(rotate90(rotate90(rotate90(r))), b)).toBe(true);
  });

  it('scaleBitmap down-averages and up-interpolates', () => {
    const b = createBitmap(4, 4, 255);
    fillRect(b, 0, 0, 2, 4, 0);
    const d = scaleBitmap(b, 2, 2);
    expect(Array.from(d.data)).toEqual([0, 255, 0, 255]);
    const u = scaleBitmap(d, 8, 8);
    expect(u.data[0]).toBe(0);
    expect(u.data[7]).toBe(255);
  });

  it('multiplyInto treats white as transparent', () => {
    const dst = createBitmap(4, 1, 128);
    const src = { width: 2, height: 1, data: new Uint8Array([255, 0]) };
    multiplyInto(dst, src, 1, 0);
    expect(Array.from(dst.data)).toEqual([128, 128, 0, 128]);
  });

  it('rgbaToGray composites alpha over white', () => {
    const g = rgbaToGray(new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]), 3, 1);
    expect(Array.from(g.data)).toEqual([0, 255, 255]);
  });

  it('crop marks are drawn outside the rect', () => {
    const b = createBitmap(100, 100);
    cropMarks(b, 20, 20, 60, 60, 8, 3, 1);
    expect(b.data[20 * 100 + 50]).toBe(255); // inside edge untouched
    const bb = inkBounds(b)!;
    expect(bb.x0).toBeLessThan(20);
    expect(bb.x1).toBeGreaterThan(80);
  });

  it('copyInto clips at the destination edge', () => {
    const dst = createBitmap(4, 4);
    copyInto(dst, createBitmap(4, 4, 0), 2, 2);
    expect(ink(dst)).toBe(4);
  });
});
