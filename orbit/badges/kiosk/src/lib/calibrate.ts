/** Printer calibration for the print-dialog path (the station applies the same offsets itself). */
import { copyInto, createBitmap, scaleBitmap, type GrayBitmap } from '../../../core/src/bitmap.ts';

export interface Calibration {
  offsetXmm: number;
  offsetYmm: number;
  scalePct: number;
}

/** Scale the page content about its top-left corner by scalePct, then shift it by the offsets (mm). */
export function calibrate(page: GrayBitmap, dpi: number, c: Calibration): GrayBitmap {
  const s = (c.scalePct || 100) / 100;
  const dx = Math.round((c.offsetXmm / 25.4) * dpi);
  const dy = Math.round((c.offsetYmm / 25.4) * dpi);
  if (dx === 0 && dy === 0 && Math.abs(s - 1) < 1e-3) return page;
  const src = Math.abs(s - 1) < 1e-3 ? page : scaleBitmap(page, page.width * s, page.height * s);
  const out = createBitmap(page.width, page.height);
  copyInto(out, src, dx, dy);
  return out;
}
