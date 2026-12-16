import { createPacked, type PackedBitmap } from '../src/jbig.ts';
import { mulberry32 } from './cases.ts';

export interface JbigCase {
  name: string;
  img: PackedBitmap;
  twoLine: boolean;
  tp: boolean;
  l0: number;
}

/** Deterministic images: noise, sparse dots, stripes, shapes, all-white, all-black; odd sizes. */
export function jbigCases(): JbigCase[] {
  const r = mulberry32(2024);
  const out: JbigCase[] = [];
  for (let t = 0; t < 60; t++) {
    const w = 1 + Math.floor(r() * 300);
    const h = 1 + Math.floor(r() * 100);
    const img = createPacked(w, h);
    const kind = t % 6;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let b = 0;
        if (kind === 0) b = r() < 0.5 ? 1 : 0;
        else if (kind === 1) b = r() < 0.03 ? 1 : 0;
        else if (kind === 2) b = ((x >> 3) + (y >> 4)) % 3 === 0 ? 1 : 0;
        else if (kind === 3) b = (y > h / 3 && y < h / 2) || x * x + y * y < 900 ? 1 : 0;
        else if (kind === 4) b = 0;
        else b = 1;
        if (b) img.data[y * img.stride + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    // multi-stripe only with the two-line template (three-line + stripes is not needed by the printer)
    const twoLine = t % 3 !== 2;
    const l0 = twoLine && t % 4 === 1 ? 1 + Math.floor(r() * h) : h;
    out.push({ name: `t${t}-${w}x${h}-k${kind}-${twoLine ? 2 : 3}line-tp${t % 5 !== 4 ? 1 : 0}-l0${l0}`, img, twoLine, tp: t % 5 !== 4, l0 });
  }
  return out;
}
