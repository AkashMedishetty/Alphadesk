import { createBitmap, fillRect, type GrayBitmap } from '@orbit/badge-core';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePdf } from '../src/pdf.ts';

/** Tiny PDF reader for our own output: xref offsets, page MediaBoxes, image XObjects. */
function readPdf(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString('latin1');
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  const [, , count] = /xref\n(\d+) (\d+)\n/.exec(text.slice(startxref))!;
  const entries = text
    .slice(startxref)
    .split('\n')
    .slice(3, 2 + Number(count));
  // every xref offset points at "<n> 0 obj"
  entries.forEach((e, i) => {
    const off = Number(e.slice(0, 10));
    expect(text.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  });
  const pages = [...text.matchAll(/\/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => ({ w: Number(m[1]), h: Number(m[2]) }));
  const images: { w: number; h: number; bpc: number; data: Buffer }[] = [];
  const re = /\/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceGray \/BitsPerComponent (\d+) \/Interpolate false \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  for (const m of text.matchAll(re)) {
    const start = m.index! + m[0].length;
    const len = Number(m[4]);
    expect(text.slice(start + len, start + len + 10)).toBe('\nendstream');
    images.push({ w: Number(m[1]), h: Number(m[2]), bpc: Number(m[3]), data: inflateSync(Buffer.from(bytes.subarray(start, start + len))) });
  }
  return { text, pages, images };
}

function sample(w: number, h: number): GrayBitmap {
  const b = createBitmap(w, h);
  fillRect(b, 2, 2, w / 2, h / 3, 0);
  for (let i = 0; i < w; i++) b.data[(h - 1) * w + i] = (i * 7) % 256;
  return b;
}

describe('encodePdf', () => {
  it('writes one page per bitmap at exact media size with a DeviceGray Flate image', () => {
    // A6 at 300 dpi → 1240×1748 px = 297.6×419.52 pt
    const a6 = sample(1240, 1748);
    const small = sample(50, 30);
    const pdf = encodePdf([a6, small], { dpi: 300, title: 'Badge (test) ü' });
    const r = readPdf(pdf);
    expect(r.text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(r.text).toContain('/Type /Pages /Count 2');
    expect(r.text).toContain('/Title (Badge \\(test\\) ?)');
    expect(r.pages).toEqual([
      { w: 297.6, h: 419.52 },
      { w: 12, h: 7.2 },
    ]);
    expect(r.images.map((i) => [i.w, i.h, i.bpc])).toEqual([
      [1240, 1748, 8],
      [50, 30, 8],
    ]);
    expect(Buffer.compare(r.images[0]!.data, Buffer.from(a6.data))).toBe(0);
    expect(Buffer.compare(r.images[1]!.data, Buffer.from(small.data))).toBe(0);
    expect(r.text).toContain('q\n297.6 0 0 419.52 0 0 cm\n/Im0 Do\nQ');
  });

  it('can embed 1-bit thresholded images (1 = white)', () => {
    const b = createBitmap(10, 2);
    b.data.set([0, 255, 127, 128, 0, 0, 0, 0, 255, 255], 0);
    const pdf = encodePdf([b], { dpi: 300, bitsPerComponent: 1 });
    const img = readPdf(pdf).images[0]!;
    expect(img.bpc).toBe(1);
    // row 0: 0 1 0 1 0 0 0 0 | 1 1 → 0b01010000, 0b11000000 ; row 1 all white → 0xff, 0xc0
    expect([...img.data]).toEqual([0b01010000, 0b11000000, 0xff, 0xc0]);
  });

  it('refuses an empty document', () => {
    expect(() => encodePdf([], { dpi: 300 })).toThrow();
  });
});
