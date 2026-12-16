import { describe, expect, it, beforeAll } from 'vitest';
import { buildTemplate, defaultDesign, designElements, normalizeDesign, prepareAttendee, templateForAttendee, templateSummary } from '../src/lib/design.ts';
import { getBuiltinTemplate, validateTemplate, renderFace, renderBadge, inkCoverage, encodePng, createBitmap, fillRect, type FontSet } from '@orbit/badge-core';
import { loadDefaultFonts } from '../../core/src/node/index.ts';

let fonts: FontSet;
beforeAll(async () => {
  fonts = await loadDefaultFonts();
});

const anita = { code: 'ORB-1', first: 'Anita', last: 'Rao', company: 'Saffron', title: 'Producer', category: 'vip' };

describe('design model', () => {
  it('default design builds a valid template identical in layout to the builtin', () => {
    const t = buildTemplate(defaultDesign('a6-portrait'));
    expect(validateTemplate(t).ok).toBe(true);
    const b = getBuiltinTemplate('a6-portrait')!;
    expect(t.front).toEqual(b.front);
    expect(t.id).toBe('custom-a6-portrait');
  });

  it('hides elements, remaps fields and scales fonts', () => {
    const d = { ...defaultDesign('a6-portrait'), hidden: ['front:title', 'front:logo'], fieldMap: { 'front:company': 'title' }, fontScale: 1.2 };
    const t = buildTemplate(d);
    expect(t.front.find((e) => e.id === 'title')).toBeUndefined();
    expect(t.front.find((e) => e.id === 'logo')).toBeUndefined();
    expect(t.front.find((e) => e.id === 'company')!.field).toBe('title');
    const first = t.front.find((e) => e.id === 'first')!;
    const orig = getBuiltinTemplate('a6-portrait')!.front.find((e) => e.id === 'first')!;
    expect(first.maxFontPt).toBeCloseTo(orig.maxFontPt! * 1.2, 1);
    expect(t.front.find((e) => e.id === 'qr')).toBeDefined();
  });

  it('back face elements are addressable on a4-fold', () => {
    const els = designElements('a4-fold');
    expect(els.some((e) => e.key === 'back:backText')).toBe(true);
    const t = buildTemplate({ ...defaultDesign('a4-fold'), hidden: ['back:rule'] });
    expect(t.back!.find((e) => e.id === 'rule')).toBeUndefined();
    expect(t.front.find((e) => e.id === 'rule')).toBeDefined();
  });

  it('normalizeDesign sanitises input', () => {
    const d = normalizeDesign({ baseId: 'bogus', fontScale: 9, logo: 'javascript:alert(1)', hidden: ['x'] } as never);
    expect(d.baseId).toBe('a6-portrait');
    expect(d.fontScale).toBe(1.4);
    expect(d.logo).toBeNull();
    expect(d.hidden).toEqual(['x']);
  });

  it('category labels are case-insensitive', () => {
    const d = { ...defaultDesign(), categoryLabels: { VIP: 'VIP Guest' } };
    expect(prepareAttendee(anita, d).category).toBe('VIP Guest');
    expect(prepareAttendee({ ...anita, category: 'Delegate' }, d).category).toBe('Delegate');
    expect(prepareAttendee(anita, null)).toBe(anita);
  });

  it('outlined categories render a hollow band (much less toner) with the label still printed', () => {
    const base = buildTemplate(defaultDesign('a6-portrait'));
    const d = { ...defaultDesign(), outlined: ['VIP'] };
    const solidT = templateForAttendee(base, d, 'Delegate');
    const outT = templateForAttendee(base, d, 'vip');
    expect(solidT).toBe(base);
    expect(outT.front.some((e) => e.type === 'band')).toBe(false);
    expect(outT.front.some((e) => e.type === 'box')).toBe(true);
    expect(validateTemplate(outT).ok).toBe(true);
    const band = base.front.find((e) => e.type === 'band')!;
    const dpi = 150;
    const crop = (t: typeof base) => {
      const face = renderFace(t, 'front', anita, { fonts, dpi }, 1, []);
      const p = dpi / 25.4;
      const x0 = Math.round(band.box.x * p), y0 = Math.round(band.box.y * p), w = Math.round(band.box.w * p), h = Math.round(band.box.h * p);
      const out = createBitmap(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.data[y * w + x] = face.data[(y0 + y) * face.width + x0 + x]!;
      return out;
    };
    const solid = inkCoverage(crop(base));
    const outline = inkCoverage(crop(outT));
    expect(solid).toBeGreaterThan(0.6);
    expect(outline).toBeLessThan(0.3);
    expect(outline).toBeGreaterThan(0.03); // border + black label text
  });

  it('a logo data URL renders through the worker path (decodePng)', () => {
    const logo = createBitmap(200, 80);
    fillRect(logo, 0, 0, 200, 80, 0);
    const png = encodePng(logo);
    const url = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    const d = normalizeDesign({ ...defaultDesign(), logo: url });
    expect(d.logo).toBe(url);
    const page = renderBadge(buildTemplate(d), anita, { fonts, dpi: 100, logo });
    const noLogo = renderBadge(buildTemplate(d), anita, { fonts, dpi: 100 });
    expect(inkCoverage(page)).toBeGreaterThan(inkCoverage(noLogo));
  });

  it('templateSummary', () => {
    expect(templateSummary(getBuiltinTemplate('a4-4up')!)).toBe('A4 · 210 × 297 mm · 4 per sheet');
  });
});
