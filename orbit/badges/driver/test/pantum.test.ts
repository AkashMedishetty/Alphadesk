import { describe, expect, it } from 'vitest';
import {
  countBlack,
  decodePantumJob,
  dotCountField,
  encodePantumJob,
  formatJobTime,
  geometryForPoints,
  makeTestPage,
  NAMED_SIZES,
  parsePantumStream,
  rasterizePage,
  resolvePageSize,
  screenBit,
  type GrayBitmap,
} from '../src/index.ts';

const fixedTime = new Date(2026, 11, 16, 9, 12);
const gray = (w: number, h: number, v = 255): GrayBitmap => ({ width: w, height: h, data: new Uint8Array(w * h).fill(v) });

describe('stream structure', () => {
  const job = encodePantumJob([gray(100, 100, 0)], { pageSize: 'A6', jobTime: fixedTime, jobOwner: 'kiosk', origin: 'printable' });
  it('PJL wrapper', () => {
    const head = new TextDecoder('latin1').decode(job.subarray(0, 120));
    expect(head.startsWith('\x1b%-12345X@PJL\r\n@PJL JOBTIME=12:09:16:12:2026\r\n@PJL JOBOWNER=kiosk\r\n@PJL ENTER LANGUAGE=PL\r\n')).toBe(true);
    expect(new TextDecoder('latin1').decode(job.subarray(job.length - 40))).toMatch(/\x1b%-12345X@PJL\r\n@PJL EOJ\r\n\x1b%-12345X\r\n$/);
  });
  it('records are checksummed and in the observed order', () => {
    const { records } = parsePantumStream(job);
    const cmds = records.map((r) => r.cmd);
    expect(cmds.slice(0, 7)).toEqual([0x1f, 0x11, 0x15, 0x12, 0x13, 0x19, 0x0c]);
    expect(cmds.filter((c) => c === 0x1a)).toHaveLength(13); // 3260 rows / 256
    expect(cmds.slice(-2)).toEqual([0x18, 0x17]);
  });
  it('decodes back to the rasterized page', () => {
    const d = decodePantumJob(job);
    const p = d.pages[0]!;
    expect([p.paperCode, p.width, p.height, p.copies, p.pageNumber]).toEqual([0x13, 2272, 3260, 1, 1]);
    expect(p.dotCount).toBe(10); // 100*100 black / 1000
    const expected = rasterizePage(gray(100, 100, 0), resolvePageSize('A6'), { origin: 'printable' });
    expect(Buffer.from(p.bitmap!.data).equals(Buffer.from(expected.data))).toBe(true);
  });
  it('sanitizes JOBOWNER', () => {
    const j = encodePantumJob([gray(8, 8)], { jobOwner: 'a\r\nb', jobTime: fixedTime });
    expect(new TextDecoder('latin1').decode(j.subarray(0, 80))).toContain('JOBOWNER=a??b\r\n');
  });
});

describe('geometry', () => {
  it('named sizes', () => {
    expect(resolvePageSize('A4')).toMatchObject({ code: 1, width: 4736, height: 6780 });
    expect(resolvePageSize('a5')).toMatchObject({ code: 0x0b, width: 3264, height: 4736 });
    expect(resolvePageSize('A6')).toMatchObject({ code: 0x13, width: 2272, height: 3260 });
    for (const s of NAMED_SIZES) expect(resolvePageSize(s.name).width % 32).toBe(0);
  });
  it('custom sizes', () => {
    expect(geometryForPoints(283, 425)).toEqual({ code: 0, ptW: 283, ptH: 425, width: 2144, height: 3312, pageWpx: 2358, pageHpx: 3541 });
    expect(geometryForPoints(227, 567)).toMatchObject({ width: 1664, height: 4488 });
    expect(resolvePageSize({ widthMm: 105, heightMm: 148 }).code).toBe(0x13); // rounds to A6 points
    expect(resolvePageSize({ widthMm: 100, heightMm: 148 }).code).toBe(0x0c); // Postcard
    expect(() => resolvePageSize('Tabloid')).toThrow();
  });
});

describe('pixels', () => {
  it('screen: 0 is black, 255 white, mid-gray ~half', () => {
    let n = 0;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      expect(screenBit(0, x, y)).toBe(1);
      expect(screenBit(255, x, y)).toBe(0);
      n += screenBit(128, x, y);
    }
    expect(n).toBeGreaterThan(100);
    expect(n).toBeLessThan(156);
  });
  it("origin 'page' drops the 118 px margins", () => {
    const g = resolvePageSize('A6');
    const page = gray(2480, 3496);
    page.data[118 * 2480 + 118] = 0; // first printable pixel
    page.data[117 * 2480 + 500] = 0; // in the top margin: dropped
    const r = rasterizePage(page, g);
    expect(countBlack(r)).toBe(1);
    expect(r.data[0]! & 0x80).toBe(0x80);
  });
  it('wider-than-raster bitmaps are cropped centred (origin printable)', () => {
    const g = resolvePageSize('A6');
    const page = gray(g.width + 21, 10);
    page.data[10] = 0; // x=10 → lands at x=0 (offset floor(21/2)=10)
    const r = rasterizePage(page, g, { origin: 'printable' });
    expect(r.data[0]! & 0x80).toBe(0x80);
  });
  it('rotate180 and negative', () => {
    const g = resolvePageSize('A6');
    const page = gray(4, 4);
    page.data[0] = 0;
    const r = rasterizePage(page, g, { origin: 'printable', rotate180: true });
    expect(r.data[r.data.length - 1]! & 1).toBe(1);
    const n = rasterizePage(gray(4, 4), g, { origin: 'printable', negative: true });
    expect(countBlack(n)).toBe(g.width * g.height);
  });
  it('dot counter is floor(n/1000) in base-64 digits', () => {
    expect(dotCountField(695556)).toEqual([55, 10, 0]);
    expect(dotCountField(31414524)).toEqual([54, 42, 7]);
    expect(dotCountField(999)).toEqual([0, 0, 0]);
  });
});

describe('options', () => {
  const page = gray(50, 50, 0);
  const one = (o: Parameters<typeof encodePantumJob>[1]) => decodePantumJob(encodePantumJob([page], { jobTime: fixedTime, ...o }), { bitmaps: false });
  it('media types and heavy flag', () => {
    expect(one({ mediaType: 'Cardstock' }).pages[0]).toMatchObject({ mediaTypeCode: 4, heavyMedia: 1 });
    expect(one({ mediaType: 'Tissue' }).pages[0]).toMatchObject({ mediaTypeCode: 5, heavyMedia: 0 });
    expect(one({ mediaType: 'Label' }).pages[0]).toMatchObject({ mediaTypeCode: 6, heavyMedia: 1 });
  });
  it('density and toner save', () => {
    expect(one({ darkness: 4 }).density).toBe(4);
    expect(one({ darkness: 4, tonerSave: true }).density).toBe(0);
    expect(() => one({ darkness: 3 as 2 })).toThrow();
  });
  it('copies and collate', () => {
    expect(one({ copies: 5 }).pages[0]!.copies).toBe(5);
    const two = decodePantumJob(encodePantumJob([page, page], { copies: 3, collate: true, jobTime: fixedTime }), { bitmaps: false });
    expect(two.pages.map((p) => [p.pageNumber, p.copies])).toEqual([[1, 1], [2, 1], [3, 1], [4, 1], [5, 1], [6, 1]]);
    const unc = decodePantumJob(encodePantumJob([page, page], { copies: 3, jobTime: fixedTime }), { bitmaps: false });
    expect(unc.pages.map((p) => [p.pageNumber, p.copies])).toEqual([[1, 3], [2, 3]]);
  });
  it('rejects unsupported settings', () => {
    expect(() => encodePantumJob([page], { dpi: 1200 as 600 })).toThrow(/600/);
    expect(() => encodePantumJob([page], { inputSlot: 'manual' as 'auto' })).toThrow(/paper-source/);
    expect(() => encodePantumJob([], {})).toThrow();
    expect(() => encodePantumJob([page], { copies: 0 })).toThrow();
  });
  it('JOBTIME format is minute:hour:day:month:year', () => {
    expect(formatJobTime(new Date(2026, 0, 2, 3, 4))).toBe('04:03:02:01:2026');
  });
});

describe('performance', () => {
  it('A6 badge page encodes quickly', () => {
    const t0 = performance.now();
    const job = encodePantumJob([makeTestPage('A6')], { pageSize: 'A6', jobTime: fixedTime });
    const ms = performance.now() - t0;
    expect(job.length).toBeGreaterThan(500);
    expect(ms).toBeLessThan(3000);
  });
});
