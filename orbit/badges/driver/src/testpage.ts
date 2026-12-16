/**
 * Built-in test/calibration page (no fonts needed): a frame 8 mm inside the sheet edge, mm rulers
 * along the top and left edges of the frame (long tick every 10 mm), a centre crosshair, a corner
 * marker that identifies the top-left of the sheet, and a 10-step gray wedge. Rendered as a
 * full-sheet 600-dpi bitmap (origin 'page').
 */

import { DPI } from './media.ts';
import type { GrayBitmap } from './pantum.ts';
import { resolvePageSize, type PageSizeSpec } from './media.ts';

const mm = (v: number) => Math.round((v * DPI) / 25.4);

export function makeTestPage(pageSize: PageSizeSpec = 'A4'): GrayBitmap {
  const g = resolvePageSize(pageSize);
  const w = Math.floor((g.ptW * DPI) / 72);
  const h = Math.floor((g.ptH * DPI) / 72);
  const data = new Uint8Array(w * h).fill(255);
  const rect = (x: number, y: number, rw: number, rh: number, v = 0) => {
    for (let yy = Math.max(0, y); yy < Math.min(h, y + rh); yy++) {
      const x0 = Math.max(0, x);
      const x1 = Math.min(w, x + rw);
      if (x1 > x0) data.fill(v, yy * w + x0, yy * w + x1);
    }
  };
  const m = mm(8);
  const t = 4; // line thickness (~0.17 mm)
  rect(m, m, w - 2 * m, t);
  rect(m, h - m - t, w - 2 * m, t);
  rect(m, m, t, h - 2 * m);
  rect(w - m - t, m, t, h - 2 * m);
  // rulers
  for (let i = 0; m + mm(i) < w - m; i++) rect(m + mm(i), m, 2, i % 10 === 0 ? mm(5) : i % 5 === 0 ? mm(3) : mm(1.5));
  for (let i = 0; m + mm(i) < h - m; i++) rect(m, m + mm(i), i % 10 === 0 ? mm(5) : i % 5 === 0 ? mm(3) : mm(1.5), 2);
  // centre crosshair
  rect(Math.floor(w / 2) - mm(10), Math.floor(h / 2) - 1, mm(20), 3);
  rect(Math.floor(w / 2) - 1, Math.floor(h / 2) - mm(10), 3, mm(20));
  // top-left orientation marker (solid triangle)
  for (let i = 0; i < mm(10); i++) rect(m + mm(8), m + mm(8) + i, mm(10) - i, 1);
  // gray wedge
  const steps = 10;
  const pw = Math.floor((w - 2 * m - mm(20)) / steps);
  for (let s = 0; s < steps; s++) rect(m + mm(10) + s * pw, Math.floor(h * 0.7), pw, mm(12), Math.round((s * 255) / (steps - 1)));
  return { width: w, height: h, data };
}
