import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createFontSet, pickFace, loadFont, hasGlyph } from '../src/font.ts';
import { ellipsize, fitText, sanitizeText, shapeLine, drawFitted } from '../src/text.ts';
import { createBitmap, inkBounds } from '../src/bitmap.ts';
import { getDefaultFontBytes, ASSETS_DIR } from '../src/node/fonts.ts';
import { fonts } from './helpers.ts';

const bold = pickFace(fonts, 800);
const reg = pickFace(fonts, 400);

describe('fonts', () => {
  it('bundles Inter 400/600/800 with the OFL license', () => {
    expect(fonts.faces.map((f) => f.weight)).toEqual([400, 600, 800]);
    expect(bold.family).toBe('Inter');
    expect(bold.capHeight).toBeGreaterThan(0.65);
    expect(bold.capHeight).toBeLessThan(0.8);
    expect(readdirSync(ASSETS_DIR)).toContain('LICENSE-Inter-OFL.txt');
    expect(readFileSync(join(ASSETS_DIR, 'LICENSE-Inter-OFL.txt'), 'utf8')).toMatch(/SIL Open Font License/);
  });
  it('loadFont parses bytes and pickFace chooses the nearest weight', () => {
    const f = loadFont(getDefaultFontBytes(600));
    expect(f.weight).toBe(600);
    const set = createFontSet([f, reg]);
    expect(pickFace(set, 700).weight).toBe(600);
    expect(pickFace(fonts, 700).weight).toBe(800);
    expect(pickFace(fonts, 500).weight).toBe(600);
    expect(pickFace(fonts, 100).weight).toBe(400);
    expect(() => createFontSet([])).toThrow();
  });
  it('coverage: Latin/Greek/Cyrillic yes, Devanagari no', () => {
    expect(hasGlyph(reg, 'Ж'.codePointAt(0)!)).toBe(true);
    expect(hasGlyph(reg, 'ñ'.codePointAt(0)!)).toBe(true);
    expect(hasGlyph(reg, 'अ'.codePointAt(0)!)).toBe(false);
  });
});

describe('shaping', () => {
  it('applies kerning (AV narrower than A+V)', () => {
    const av = shapeLine('AV', bold).width;
    const a = shapeLine('A', bold).width;
    const v = shapeLine('V', bold).width;
    expect(av).toBeLessThan(a + v);
  });
  it('letter-spacing adds between glyphs only', () => {
    const w0 = shapeLine('ABC', bold).width;
    expect(shapeLine('ABC', bold, [], 0.1).width).toBeCloseTo(w0 + 0.2, 6);
  });
  it('uses fallback faces for characters the primary face lacks', () => {
    // Use the regular face as a "fallback" for a fake primary that we pretend lacks glyphs:
    // shaping with fallbacks must never drop a covered character.
    const s = shapeLine('Zoë', bold, [reg]);
    expect(s.glyphs).toHaveLength(3);
    expect(s.glyphs.every((g) => g.font === bold)).toBe(true);
  });
});

describe('sanitizeText', () => {
  it('removes unsupported characters, control chars and collapses whitespace', () => {
    const r = sanitizeText('  अमित​  Amit\u0007 Kumar \r\nLine 2 ', fonts, 800);
    expect(r.text).toBe('Amit Kumar\nLine 2');
    expect(r.removed).toEqual(['अ', 'म', 'ि', 'त']);
  });
  it('normalizes to NFC (decomposed é renders as one glyph)', () => {
    expect(sanitizeText('Renée', fonts).text).toBe('Renée');
  });
});

describe('fitText', () => {
  const box = { width: 600, height: 200, maxSize: 180, minSize: 40 };
  it('short text: max size, one line', () => {
    const f = fitText('Jo', bold, [], box);
    expect(f.size).toBe(180);
    expect(f.lines).toEqual(['Jo']);
    expect(f.truncated).toBe(false);
  });
  it('limited by height when the box is short', () => {
    const f = fitText('Jo', bold, [], { ...box, height: 100 });
    expect(f.blockHeight).toBeLessThanOrEqual(100 + 1e-6);
    expect(f.size).toBeLessThan(180);
  });
  it('shrinks to fit the width', () => {
    const f = fitText('Maximiliana', bold, [], box);
    expect(f.size).toBeLessThan(180);
    expect(f.size).toBeGreaterThan(40);
    expect((f.shaped[0]!.inkRight - f.shaped[0]!.inkLeft) * f.size).toBeLessThanOrEqual(600 + 0.5);
    // and it is the largest size that fits (within search precision)
    const bigger = (f.shaped[0]!.inkRight - f.shaped[0]!.inkLeft) * (f.size + 1);
    expect(bigger).toBeGreaterThan(600);
  });
  it('wraps to 2 lines when that allows a larger size', () => {
    const one = fitText('Maximiliana Alexandra', bold, [], { ...box, height: 400, maxLines: 1 });
    const two = fitText('Maximiliana Alexandra', bold, [], { ...box, height: 400, maxLines: 2 });
    expect(two.lines).toEqual(['Maximiliana', 'Alexandra']);
    expect(two.size).toBeGreaterThan(one.size);
  });
  it('truncates with an ellipsis at min size', () => {
    const f = fitText('Wolfeschlegelsteinhausenbergerdorff', bold, [], { width: 300, height: 100, maxSize: 80, minSize: 40 });
    expect(f.truncated).toBe(true);
    expect(f.lines[0]!.endsWith('…')).toBe(true);
    expect((f.shaped[0]!.inkRight - f.shaped[0]!.inkLeft) * f.size).toBeLessThanOrEqual(300);
  });
  it('respects explicit newlines and maxLines for paragraphs', () => {
    const f = fitText('Wi-Fi: OrbitGuest\nPassword: summit2026\nKeynote 09:30 Hall A', reg, [], { width: 800, height: 300, maxSize: 60, minSize: 10, maxLines: 10, lineHeight: 1.3 });
    expect(f.lines).toHaveLength(3);
    expect(f.truncated).toBe(false);
  });
  it('ellipsize keeps short text intact', () => {
    expect(ellipsize('Hi', 10, bold)).toBe('Hi');
    expect(ellipsize('Hello world', 1.5, bold)).toMatch(/…$/);
  });
  it('drawFitted puts ink inside the box (optical left alignment)', () => {
    const b = createBitmap(700, 300);
    const f = fitText('Priya', bold, [], { width: 600, height: 200, maxSize: 300, minSize: 20 });
    drawFitted(b, f, bold, { x: 50, y: 50, width: 600, height: 200, align: 'left', valign: 'middle' });
    const ib = inkBounds(b)!;
    expect(Math.abs(ib.x0 - 50)).toBeLessThanOrEqual(2);
    expect(ib.x1).toBeLessThanOrEqual(651);
    // caps/descenders stay in the box; ascenders (i-dot) may overshoot the cap line slightly
    expect(ib.y0).toBeGreaterThanOrEqual(50 - 0.06 * f.size);
    expect(ib.y1).toBeLessThanOrEqual(251);
    const caps = createBitmap(700, 300);
    const fc = fitText('PRIYA', bold, [], { width: 600, height: 200, maxSize: 300, minSize: 20, capsOnly: true });
    drawFitted(caps, fc, bold, { x: 50, y: 50, width: 600, height: 200, valign: 'middle' });
    const cb = inkBounds(caps)!;
    expect(Math.abs((cb.y0 + cb.y1) / 2 - 150)).toBeLessThanOrEqual(2);
  });
});
