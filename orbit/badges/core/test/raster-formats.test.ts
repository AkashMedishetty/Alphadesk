import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { bitmapsEqual, createBitmap } from '../src/bitmap.ts';
import { ByteWriter, decodeRasterPixels, encodeRasterPixels } from '../src/rle.ts';
import { PWG_HEADER_SIZE, buildPwgHeader, decodePwgRaster, encodePwgRaster, parsePwgHeader } from '../src/pwg.ts';
import { decodeUrf, encodeUrf } from '../src/urf.ts';
import { decodePng, encodePng } from '../src/png.ts';
import { renderBadge } from '../src/render.ts';
import { getBuiltinTemplate } from '../src/templates.ts';
import { fonts, randomBitmap, sample } from './helpers.ts';

describe('run-length line compression', () => {
  it('roundtrips edge cases: single pixels, 128+ runs, literals, repeated lines', () => {
    const w = 300;
    const h = 600;
    const b = randomBitmap(w, h, 7);
    // >256 identical lines
    for (let y = 10; y < 300; y++) b.data.copyWithin(y * w, 9 * w, 10 * w);
    const out = new ByteWriter(16);
    encodeRasterPixels(out, b.data, w, h, 1);
    const enc = out.result();
    const { data, end } = decodeRasterPixels(enc, 0, w, h, 1);
    expect(end).toBe(enc.length);
    expect(Buffer.from(data).equals(Buffer.from(b.data))).toBe(true);
  });

  it('compresses blank pages to almost nothing', () => {
    const b = createBitmap(1240, 1748);
    const out = new ByteWriter();
    encodeRasterPixels(out, b.data, b.width, b.height, 1);
    // ceil(1748/256)=7 line groups × (1 + 10 runs×2 bytes)
    expect(out.len).toBeLessThan(200);
  });

  it('handles 3-byte pixels and the 128 fill-to-white code', () => {
    const w = 5;
    const rgb = new Uint8Array([1, 2, 3, 1, 2, 3, 9, 9, 9, 4, 5, 6, 7, 8, 9]);
    const out = new ByteWriter();
    encodeRasterPixels(out, rgb, w, 1, 3);
    expect(Array.from(decodeRasterPixels(out.result(), 0, w, 1, 3).data)).toEqual(Array.from(rgb));
    // hand-made: line repeat 1, literal 2 px [0, 10], then fill rest
    const hand = new Uint8Array([1, 255, 0, 10, 128]);
    const d = decodeRasterPixels(hand, 0, 6, 2, 1);
    expect(Array.from(d.data)).toEqual([0, 10, 255, 255, 255, 255, 0, 10, 255, 255, 255, 255]);
  });

  it('rejects truncated and overflowing data', () => {
    expect(() => decodeRasterPixels(new Uint8Array([0, 5]), 0, 4, 1, 1)).toThrow();
    expect(() => decodeRasterPixels(new Uint8Array([0, 9, 0]), 0, 4, 1, 1)).toThrow(/overflow/);
  });
});

describe('PWG Raster', () => {
  it('writes a spec-conformant header', () => {
    const page = { width: 1240, height: 1748, data: new Uint8Array(1240 * 1748).fill(255) };
    const doc = encodePwgRaster([page], { dpi: 300, pageSizeName: 'iso_a6_105x148mm', pageSizeMm: { width: 105, height: 148 }, printQuality: 4, printContentOptimize: 'text-and-graphics' });
    expect(new TextDecoder().decode(doc.subarray(0, 4))).toBe('RaS2');
    const dv = new DataView(doc.buffer, doc.byteOffset);
    const at = (off: number) => dv.getUint32(4 + off); // offsets within the header
    expect(new TextDecoder().decode(doc.subarray(4, 13))).toBe('PwgRaster'); // MediaClass
    expect(at(276)).toBe(300); // HWResolution x
    expect(at(280)).toBe(300);
    expect(at(352)).toBe(298); // PageSize width in points (105 mm)
    expect(at(356)).toBe(420);
    expect(at(372)).toBe(1240); // cupsWidth
    expect(at(376)).toBe(1748); // cupsHeight
    expect(at(384)).toBe(8); // cupsBitsPerColor
    expect(at(388)).toBe(8); // cupsBitsPerPixel
    expect(at(392)).toBe(1240); // cupsBytesPerLine
    expect(at(396)).toBe(0); // chunky
    expect(at(400)).toBe(18); // sgray
    expect(at(420)).toBe(1); // cupsNumColors
    expect(at(452)).toBe(1); // TotalPageCount
    expect(at(456)).toBe(1); // CrossFeedTransform
    expect(at(460)).toBe(1); // FeedTransform
    expect(at(452 + 8 * 4)).toBe(4); // PrintQuality
    expect(new TextDecoder().decode(doc.subarray(4 + 1732, 4 + 1732 + 16))).toBe('iso_a6_105x148mm');
    expect(new TextDecoder().decode(doc.subarray(4 + 192, 4 + 192 + 17))).toBe('text-and-graphics');
    const h = parsePwgHeader(doc, 4);
    expect(h.pageSizeName).toBe('iso_a6_105x148mm');
    expect(h.colorSpace).toBe(18);
    expect(buildPwgHeader({ width: 1, height: 1, hwResolution: [600, 600] }).length).toBe(PWG_HEADER_SIZE);
  });

  it('encode → decode roundtrip of a rendered badge is bit-identical (multi-page)', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const p1 = renderBadge(t, sample, { fonts, dpi: 150 });
    const p2 = renderBadge(t, { ...sample, first: 'Arjun', category: 'VIP' }, { fonts, dpi: 150 });
    const doc = encodePwgRaster([p1, p2], { dpi: 150 });
    const pages = decodePwgRaster(doc);
    expect(pages).toHaveLength(2);
    expect(bitmapsEqual(pages[0]!.bitmap, p1)).toBe(true);
    expect(bitmapsEqual(pages[1]!.bitmap, p2)).toBe(true);
    expect(pages[1]!.header.totalPageCount).toBe(2);
    expect(doc.length).toBeLessThan(p1.data.length / 4); // compresses well
  });

  it('roundtrips random content', () => {
    const b = randomBitmap(513, 77, 3);
    expect(bitmapsEqual(decodePwgRaster(encodePwgRaster([b], { dpi: 300 }))[0]!.bitmap, b)).toBe(true);
  });

  it('rejects non-PWG data', () => {
    expect(() => decodePwgRaster(new TextEncoder().encode('UNIRAST\0xxxxxx'))).toThrow(/not a PWG/);
  });
});

describe('Apple Raster (URF)', () => {
  it('writes the UNIRAST header and sGray page header', () => {
    const b = randomBitmap(64, 32, 5);
    const doc = encodeUrf([b, b], { dpi: 300, quality: 4 });
    expect(new TextDecoder().decode(doc.subarray(0, 8))).toBe('UNIRAST\0');
    const dv = new DataView(doc.buffer, doc.byteOffset);
    expect(dv.getUint32(8)).toBe(2);
    expect(doc[12]).toBe(8); // bpp
    expect(doc[13]).toBe(0); // sGray
    expect(doc[14]).toBe(1); // simplex
    expect(doc[15]).toBe(4); // quality
    expect(dv.getUint32(12 + 12)).toBe(64);
    expect(dv.getUint32(12 + 16)).toBe(32);
    expect(dv.getUint32(12 + 20)).toBe(300);
  });

  it('encode → decode roundtrip is bit-identical', () => {
    const t = getBuiltinTemplate('insert-4x3')!;
    const p = renderBadge(t, sample, { fonts, dpi: 100 });
    const b = randomBitmap(301, 99, 9);
    const pages = decodeUrf(encodeUrf([p, b], { dpi: 100 }));
    expect(bitmapsEqual(pages[0]!.bitmap, p)).toBe(true);
    expect(bitmapsEqual(pages[1]!.bitmap, b)).toBe(true);
    expect(pages[0]!.header.dpi).toBe(100);
  });
});

describe('PNG', () => {
  it('gray encode → decode roundtrip', () => {
    const b = randomBitmap(123, 45, 11);
    const png = encodePng(b, { dpi: 300 });
    expect(Array.from(png.subarray(1, 4))).toEqual([80, 78, 71]);
    expect(bitmapsEqual(decodePng(png), b)).toBe(true);
  });

  it('decodes RGBA with alpha over white', () => {
    // build an RGBA PNG by hand: 2x1, pixel0 opaque red, pixel1 transparent
    const raw = new Uint8Array([0, 255, 0, 0, 255, 0, 0, 0, 0]);
    const ihdr = new Uint8Array([0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, data.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(data, 8);
      return out; // CRC not verified by decoder
    };
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
    const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      png.set(p, o);
      o += p.length;
    }
    const g = decodePng(png);
    expect(g.width).toBe(2);
    expect(g.data[0]).toBe(54); // 0.2126 * 255
    expect(g.data[1]).toBe(255);
  });
});
