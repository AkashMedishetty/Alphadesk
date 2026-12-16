import { describe, expect, it } from 'vitest';
import { cropBitmap, inkBounds, rotate180, createBitmap, fillRect } from '../src/bitmap.ts';
import { encodeQr, drawQr } from '../src/qr.ts';
import {
  contentScaleFor,
  mmToPx,
  pageSizePx,
  renderBadge,
  renderFace,
  renderSheet,
  renderTestPage,
  resolveField,
} from '../src/render.ts';
import { BUILTIN_TEMPLATES, badgesPerSheet, getBuiltinTemplate, slotFootprint, validateTemplate } from '../src/templates.ts';
import { encodePwgRaster } from '../src/pwg.ts';
import { ctx, fonts, meanGray, sample, scanQr } from './helpers.ts';

describe('QR', () => {
  it.each(['ORB-2026-00042', '12345678901234', 'https://tickets.example.com/c/9f8e7d6c5b4a', 'Zoë Ñúñez — VIP ✓'])(
    'encodes and scans back %s',
    (payload) => {
      const m = encodeQr(payload, 'M');
      const b = createBitmap(400, 400);
      const d = drawQr(b, m, 0, 0, 400, 400, { quietZone: 4 })!;
      expect(Number.isInteger(d.modulePx)).toBe(true);
      expect(scanQr(b)).toBe(payload);
    },
  );
  it('chooses compact modes', () => {
    expect(encodeQr('1234').mode).toBe('Numeric');
    expect(encodeQr('ORB-1').mode).toBe('Alphanumeric');
    expect(encodeQr('orb-1').mode).toBe('Byte');
    expect(encodeQr('ORB-2026-00042').version).toBe(1);
  });
  it('returns null when the box is too small', () => {
    expect(drawQr(createBitmap(10, 10), encodeQr('X'), 0, 0, 10, 10)).toBeNull();
  });
});

describe('templates', () => {
  it('all built-ins validate and fit on their page', () => {
    for (const t of BUILTIN_TEMPLATES) {
      const v = validateTemplate(t);
      expect(v.ok, `${t.id}: ${!v.ok ? v.errors.join('; ') : ''}`).toBe(true);
    }
    expect(BUILTIN_TEMPLATES.map((t) => t.id)).toEqual(['a6-portrait', 'a4-fold', 'a4-4up', 'insert-4x3']);
    expect(badgesPerSheet(getBuiltinTemplate('a4-4up')!)).toBe(4);
    expect(badgesPerSheet(getBuiltinTemplate('a4-fold')!)).toBe(1);
    expect(badgesPerSheet(getBuiltinTemplate('insert-4x3')!)).toBe(4);
    const ins = getBuiltinTemplate('insert-4x3')!;
    expect(slotFootprint(ins, ins.slots[0]!)).toEqual({ x: 24, y: 41.5, w: 76, h: 102 });
  });
  it('reports validation errors', () => {
    const bad = validateTemplate({ id: 'x y', name: '', page: { width: 0, height: 1, media: '' }, badge: { width: 10, height: 10 }, safeMarginMm: 1, slots: [{ x: 500, y: 0, face: 'back', badge: 0 }], front: [{ type: 'text', box: { x: 0, y: 0, w: 1, h: 1 } }] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.join('\n')).toMatch(/id:/);
      expect(bad.errors.join('\n')).toMatch(/back face used/);
      expect(bad.errors.join('\n')).toMatch(/needs field or text/);
    }
    expect(validateTemplate(null).ok).toBe(false);
  });
  it('getBuiltinTemplate returns an independent copy', () => {
    const a = getBuiltinTemplate('a6-portrait')!;
    a.front.length = 0;
    expect(getBuiltinTemplate('a6-portrait')!.front.length).toBeGreaterThan(5);
  });
});

describe('renderBadge', () => {
  it('A6 @300 dpi: page size, scannable QR, black band with white text, no warnings', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const p = renderBadge(t, sample, { fonts, dpi: 300, context: ctx });
    expect([p.width, p.height]).toEqual([1240, 1748]);
    expect(p.warnings).toEqual([]);
    expect(scanQr(p)).toBe(sample.code);
    // band area is mostly black, but contains white text
    const band = t.front.find((e) => e.id === 'band')!.box;
    const px = (mm: number) => Math.round(mmToPx(mm, 300));
    const g = meanGray(p, px(band.x), px(band.y), px(band.x + band.w), px(band.y + band.h));
    expect(g).toBeGreaterThan(20);
    expect(g).toBeLessThan(110);
    // nothing printed inside the printer's 4 mm unprintable margin
    const m = px(4);
    expect(meanGray(p, 0, 0, p.width, m)).toBe(255);
    expect(meanGray(p, 0, p.height - m, p.width, p.height)).toBe(255);
    expect(meanGray(p, 0, 0, m, p.height)).toBe(255);
  });

  it('first name is the largest text and is left-aligned to the margin', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const face = renderFace(t, 'front', { code: 'X1', first: 'Priya' }, { fonts, dpi: 200 });
    const b = inkBounds(face)!;
    const firstBox = t.front.find((e) => e.id === 'first')!.box;
    const px = (mm: number) => mmToPx(mm, 200);
    expect(Math.abs(b.x0 - px(firstBox.x + 0.4))).toBeLessThan(px(1.2));
    // ink of the name occupies a big chunk of the box height (cap height ≥ 60% of the 30 mm box)
    const name = inkBounds(cropBitmap(face, 0, Math.round(px(firstBox.y)), face.width, Math.round(px(firstBox.h))))!;
    expect(name.y1 - name.y0).toBeGreaterThan(px(firstBox.h) * 0.6);
  });

  it('auto-fits long names (2 lines) and truncates with ellipsis as a last resort, with warnings', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const p = renderBadge(
      t,
      {
        code: 'LONG-1',
        first: 'Maximiliana Alexandra',
        last: 'Vandenberghe-Wolfeschlegelsteinhausen',
        company: 'International Federation of Exhibition and Conference Organisers and Allied Trades Worldwide Association for the Promotion of Very Long Company Names Everywhere',
        category: 'Exhibitor Staff',
      },
      { fonts, dpi: 150, context: ctx },
    );
    expect(p.warnings.some((w) => /company: text truncated/.test(w))).toBe(true);
    expect(p.warnings.some((w) => /first/.test(w))).toBe(false);
    expect(scanQr(p)).toBe('LONG-1');
  });

  it('strips characters no font can render and reports them', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const p = renderBadge(t, { code: 'D1', first: 'अमित Amit', last: 'Ölçek' }, { fonts, dpi: 100 });
    expect(p.warnings).toContain('front.first: removed unsupported characters "अमित"');
    expect(p.warnings.join()).not.toMatch(/last/);
  });

  it('empty category → no band, missing code → QR omitted with warning', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const p = renderBadge(t, { code: '', first: 'Ana' }, { fonts, dpi: 100 });
    expect(p.warnings.some((w) => /QR omitted/.test(w))).toBe(true);
    const band = t.front.find((e) => e.id === 'band')!.box;
    const px = (mm: number) => Math.round(mmToPx(mm, 100));
    expect(meanGray(p, px(band.x), px(band.y), px(band.x + band.w), px(band.y + band.h))).toBe(255);
  });

  it('a4-fold: back face is rotated 180° on the bottom half and both QRs scan', () => {
    const t = getBuiltinTemplate('a4-fold')!;
    const p = renderBadge(t, sample, { fonts, dpi: 200, context: { ...ctx, backText: 'Wi-Fi: OrbitGuest / summit2026\nHall A keynote 09:30' } });
    expect([p.width, p.height]).toEqual([1654, 2339]);
    expect(pageSizePx(t, 200)).toEqual({ width: 1654, height: 2339 });
    const half = Math.round(mmToPx(148.5, 200));
    const top = cropBitmap(p, 0, 0, Math.round(mmToPx(105, 200)), half);
    const bottom = rotate180(cropBitmap(p, 0, half, Math.round(mmToPx(105, 200)), p.height - half));
    expect(scanQr(top)).toBe(sample.code);
    expect(scanQr(bottom)).toBe(sample.code);
    // right half (inside panels) only holds the faint fold instructions
    const right = cropBitmap(p, Math.round(mmToPx(110, 200)), Math.round(mmToPx(50, 200)), Math.round(mmToPx(90, 200)), Math.round(mmToPx(95, 200)));
    expect(inkBounds(right)).toBeNull();
  });

  it('a4-4up: slot option places the badge in the right quadrant with crop marks', () => {
    const t = getBuiltinTemplate('a4-4up')!;
    const p = renderBadge(t, sample, { fonts, dpi: 150, slot: 3, context: ctx });
    const midX = Math.round(p.width / 2);
    const midY = Math.round(p.height / 2);
    expect(meanGray(p, 0, 0, midX - 10, midY - 10)).toBe(255); // quadrant 0 empty
    expect(scanQr(cropBitmap(p, midX, midY, p.width - midX, p.height - midY))).toBe(sample.code);
    expect(() => renderBadge(t, sample, { fonts, slot: 4 })).toThrow(RangeError);
  });

  it('renderSheet fills all slots and paginates', () => {
    const t = getBuiltinTemplate('insert-4x3')!;
    const people = Array.from({ length: 5 }, (_, i) => ({ ...sample, code: `C${i}` }));
    const pages = renderSheet(t, people, { fonts, dpi: 150, context: ctx });
    expect(pages).toHaveLength(2);
    // page 2 holds one badge in slot 0 only
    const p2 = pages[1]!;
    const fp = slotFootprint(t, t.slots[1]!);
    const px = (mm: number) => Math.round(mmToPx(mm, 150));
    expect(meanGray(p2, px(fp.x + 2), px(fp.y + 2), px(fp.x + fp.w - 2), px(fp.y + fp.h - 2))).toBe(255);
    expect(scanQr(cropBitmap(pages[0]!, 0, 0, px(105), px(148)))).toBe('C0');
  });

  it('shrinks content when the printer margins exceed the template safe area', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    expect(contentScaleFor(t, { top: 4, right: 4, bottom: 4, left: 4 })).toBe(1);
    const s = contentScaleFor(t, { top: 10, right: 10, bottom: 10, left: 10 });
    expect(s).toBeLessThan(1);
    const p = renderBadge(t, sample, { fonts, dpi: 150, printerMarginMm: 10 });
    expect(p.warnings.some((w) => /scaled/.test(w))).toBe(true);
    const b = inkBounds(p)!;
    expect(b.x0).toBeGreaterThanOrEqual(Math.round(mmToPx(10, 150)));
    expect(scanQr(p)).toBe(sample.code);
  });

  it('logo is scaled into its box and composited', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    const logo = createBitmap(200, 80);
    fillRect(logo, 0, 0, 200, 80, 0);
    const p = renderBadge(t, sample, { fonts, dpi: 150, logo });
    const box = t.front.find((e) => e.id === 'logo')!.box;
    const px = (mm: number) => Math.round(mmToPx(mm, 150));
    expect(meanGray(p, px(box.x + 1), px(box.y + 1), px(box.x + box.w - 1), px(box.y + box.h - 1))).toBeLessThan(5);
  });

  it('resolves fields from attendee, extra and context', () => {
    const a = { code: 'Q', first: ' Ana ', last: 'Lee', extra: { table: 12 } };
    expect(resolveField('fullName', a)).toBe('Ana Lee');
    expect(resolveField('initials', a)).toBe('AL');
    expect(resolveField('extra.table', a)).toBe('12');
    expect(resolveField('table', a)).toBe('12');
    expect(resolveField('event', a, { eventName: 'Summit' })).toBe('Summit');
    expect(resolveField('wifi', a, { wifi: 'Guest' })).toBe('Guest');
  });

  it('renders a test page', () => {
    const p = renderTestPage({ width: 105, height: 148, media: 'iso_a6_105x148mm' }, { fonts, dpi: 150, printerName: 'Pantum' });
    expect(scanQr(p)).toBe('ORBIT-TEST-PAGE');
  });

  it('PERF: A6 @300 dpi render + PWG encode', () => {
    const t = getBuiltinTemplate('a6-portrait')!;
    // warm-up (font parsing caches, JIT)
    for (let i = 0; i < 3; i++) renderBadge(t, { ...sample, first: `W${i}` }, { fonts, dpi: 300, context: ctx });
    const N = 10;
    const names = ['Priya', 'Maximiliana', 'Jo', 'Arjun', 'Élodie', 'Kwame', 'Sofía', 'Liam', 'Mei', 'Oluwaseun'];
    let renderMs = 0;
    let encodeMs = 0;
    for (let i = 0; i < N; i++) {
      const t0 = performance.now();
      const p = renderBadge(t, { ...sample, first: names[i]!, code: `ORB-${i}` }, { fonts, dpi: 300, context: ctx });
      const t1 = performance.now();
      encodePwgRaster([p], { dpi: 300 });
      encodeMs += performance.now() - t1;
      renderMs += t1 - t0;
    }
    const r = renderMs / N;
    const e = encodeMs / N;
    console.log(`[perf] A6 @300dpi (1240x1748): render ${r.toFixed(1)} ms, PWG encode ${e.toFixed(1)} ms, total ${(r + e).toFixed(1)} ms (avg of ${N})`);
    expect(r).toBeLessThan(300);
  });
});
