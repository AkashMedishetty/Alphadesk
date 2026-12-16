import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sha256Hex, makePinCache, checkPinCache, PinThrottle } from '../src/lib/pin.ts';
import { buildPrintHtml } from '../src/lib/print-dialog.ts';
import { calibrate } from '../src/lib/calibrate.ts';
import { createBitmap, fillRect } from '@orbit/badge-core';
import { parseHash, routeToHash } from '../src/lib/app.svelte.ts';

describe('sha256 / PIN cache', () => {
  it('matches node:crypto for many lengths', () => {
    for (const s of ['', 'abc', 'salt:1234', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), 'ünïcødé ✓'.repeat(9)]) {
      expect(sha256Hex(s)).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });
  it('checks cached PINs', () => {
    const c = makePinCache('2468', 'pepper');
    expect(checkPinCache('2468', c)).toBe(true);
    expect(checkPinCache('2469', c)).toBe(false);
    expect(checkPinCache('2468', null)).toBe(false);
  });
  it('throttles after 5 failures', () => {
    let now = 0;
    const t = new PinThrottle(() => now);
    for (let i = 0; i < 4; i++) t.fail();
    expect(t.lockedForMs).toBe(0);
    t.fail();
    expect(t.lockedForMs).toBe(30000);
    now += 30001;
    expect(t.lockedForMs).toBe(0);
    t.fail();
    expect(t.lockedForMs).toBe(60000);
    t.ok();
    expect(t.lockedForMs).toBe(0);
  });
});

describe('print dialog document', () => {
  it('sets @page to the media size with zero margins and one page per image', () => {
    const html = buildPrintHtml(['blob:a', 'blob:b'], { widthMm: 105, heightMm: 148 }, 'Anita <Rao>');
    expect(html).toContain('@page { size: 105mm 148mm; margin: 0; }');
    expect(html).toContain('img { display: block; width: 105mm; height: 148mm;');
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('<img src="blob:a" alt="" class="br">');
    expect(html).toContain('<title>Anita &lt;Rao&gt;</title>');
    expect(buildPrintHtml(['x'], { widthMm: 210, heightMm: 297.004 })).toContain('size: 210mm 297mm');
  });
});

describe('calibrate', () => {
  it('shifts content by offset mm at the page dpi', () => {
    const page = createBitmap(300, 300);
    fillRect(page, 0, 0, 10, 10, 0);
    const out = calibrate(page, 254, { offsetXmm: 1, offsetYmm: 2, scalePct: 100 }); // 10 px/mm
    expect(out.data[0]).toBe(255);
    expect(out.data[20 * 300 + 10]).toBe(0);
    expect(out.data[29 * 300 + 19]).toBe(0);
    expect(out.data[30 * 300 + 20]).toBe(255);
    expect(calibrate(page, 254, { offsetXmm: 0, offsetYmm: 0, scalePct: 100 })).toBe(page);
    const scaled = calibrate(page, 254, { offsetXmm: 0, offsetYmm: 0, scalePct: 50 });
    expect(scaled.data[4 * 300 + 4]).toBe(0);
    expect(scaled.data[6 * 300 + 6]).toBe(255);
  });
});

describe('routes', () => {
  it('parses kiosk routes and staff deep links', () => {
    expect(parseHash('#/')).toEqual({ name: 'attract' });
    expect(parseHash('#/search')).toEqual({ name: 'search' });
    expect(parseHash('#/confirm/42')).toEqual({ name: 'confirm', id: '42' });
    expect(parseHash('#/staff/printer')).toEqual({ name: 'staff', tab: 'printer', arg: undefined });
    expect(parseHash('#/staff/attendee/ORB-7')).toEqual({ name: 'staff', tab: 'attendees', arg: 'code:ORB-7' });
    expect(parseHash('#/print?code=ORB-7&template=a4-4up')).toEqual({ name: 'staff', tab: 'attendees', arg: 'print:ORB-7:a4-4up' });
    expect(parseHash('#/staff/bogus')).toMatchObject({ tab: 'dashboard' });
    expect(parseHash('#/nope')).toEqual({ name: 'attract' });
    expect(routeToHash({ name: 'confirm', id: 'a b' })).toBe('#/confirm/a%20b');
    expect(routeToHash({ name: 'staff', tab: 'designer' })).toBe('#/staff/designer');
    expect(routeToHash({ name: 'attract' })).toBe('#/');
  });
});
