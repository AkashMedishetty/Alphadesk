import jsQRmod from 'jsqr';

type JsQr = (data: Uint8ClampedArray, w: number, h: number, o?: { inversionAttempts?: string }) => { data: string } | null;
const jsQR = ((jsQRmod as unknown as { default?: JsQr }).default ?? jsQRmod) as unknown as JsQr;
import { type GrayBitmap, grayToRgba } from '../src/bitmap.ts';
import { loadDefaultFonts } from '../src/node/fonts.ts';

export const fonts = loadDefaultFonts();

export function scanQr(b: GrayBitmap): string | null {
  const r = jsQR(grayToRgba(b), b.width, b.height, { inversionAttempts: 'dontInvert' });
  return r ? r.data : null;
}

export const sample = {
  code: 'ORB-2026-00042',
  first: 'Priya',
  last: 'Raghunathan',
  company: 'Northwind Events Pvt Ltd',
  title: 'Head of Partnerships',
  category: 'Speaker',
};

export const ctx = { eventName: 'Orbit Summit 2026', eventDate: '14–15 March · Bengaluru' };

/** Mean gray of a rectangle (0 black … 255 white). */
export function meanGray(b: GrayBitmap, x0: number, y0: number, x1: number, y1: number): number {
  let s = 0;
  let n = 0;
  for (let y = Math.max(0, y0); y < Math.min(b.height, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(b.width, x1); x++) {
      s += b.data[y * b.width + x]!;
      n++;
    }
  return n ? s / n : 255;
}

export function randomBitmap(w: number, h: number, seed = 1): GrayBitmap {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) >>> 24);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) {
    // mix of runs and noise, and some fully repeated lines
    const y = Math.floor(i / w);
    if (y % 7 === 3) data[i] = 255;
    else if (rnd() < 40) data[i] = rnd();
    else data[i] = (Math.floor((i % w) / 9) * 37) & 0xff;
  }
  return { width: w, height: h, data };
}
