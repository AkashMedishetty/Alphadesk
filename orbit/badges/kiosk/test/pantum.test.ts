import { describe, expect, it } from 'vitest';
import { decodePantumJob } from '@orbit/pantum-driver';
import { getBuiltinTemplate, renderBadge } from '../../core/src/index.ts';
import { loadDefaultFonts } from '../../core/src/node/index.ts';
import { mapDarkness, mapMediaType, namedSizeFor, pantumPlan, PANTUM_DIRECT_OPTIONS } from '../src/lib/pantum-map.ts';
import { buildPantumJob, placeOnSheet } from '../src/lib/pantum-job.ts';
import { blockingProblem, usbAvailability, usbErrorMessage } from '../src/lib/usb-direct.svelte.ts';
import { blankProfile, darknessKey, pageSizeChoices, validateProfile } from '../src/lib/printer-info.ts';
import type { MediaProfile } from '../src/lib/types.ts';

const prof = (p: Partial<MediaProfile>): MediaProfile => ({ ...blankProfile(), name: 'x', ...p });
const A6 = { width: 105, height: 148 };
const A4 = { width: 210, height: 297 };

describe('MediaProfile → Pantum driver options (driver README mapping table)', () => {
  it('page sizes: named, B5 → ISOB5, 4x6, custom, and the template page without a profile', () => {
    expect(pantumPlan(null, A6)).toMatchObject({ pageSize: 'A6', sheetMm: A6, errors: [], warnings: [] });
    expect(pantumPlan(null, A4).pageSize).toBe('A4');
    expect(pantumPlan(prof({ pageSize: 'A4' }), A4)).toMatchObject({ pageSize: 'A4', errors: [] });
    expect(pantumPlan(prof({ pageSize: 'B5' }), { width: 176, height: 250 })).toMatchObject({ pageSize: 'ISOB5', sheetMm: { width: 176, height: 250 } });
    expect(pantumPlan(prof({ pageSize: '4x6' }), { width: 101.6, height: 152.4 }).pageSize).toEqual({ widthMm: 101.6, heightMm: 152.4 });
    expect(pantumPlan(prof({ pageSize: 'Custom', customWmm: 100, customHmm: 150 }), { width: 100, height: 150 })).toMatchObject({ pageSize: { widthMm: 100, heightMm: 150 }, errors: [] });
    expect(namedSizeFor(148, 105)).toBe('A6'); // landscape page → A6 sheet
  });

  it('rejects sizes the BP2310 cannot feed and pages larger than the paper', () => {
    const small = pantumPlan(prof({ pageSize: 'Custom', customWmm: 90, customHmm: 120 }), { width: 90, height: 120 });
    expect(small.errors.join(' ')).toMatch(/outside the BP2310’s limits/);
    expect(pantumPlan(prof({ pageSize: 'Custom' }), A6).errors.join(' ')).toMatch(/needs a width and a height/);
    expect(pantumPlan(prof({ pageSize: 'A6' }), A4).errors.join(' ')).toMatch(/larger than the paper/);
    // a page that only fits sideways is fine (rotated onto the sheet)
    expect(pantumPlan(prof({ pageSize: 'A6' }), { width: 148, height: 105 }).errors).toEqual([]);
    // smaller page on larger paper → allowed with a warning
    expect(pantumPlan(prof({ pageSize: 'A4' }), A6).warnings.join(' ')).toMatch(/placed on 210×297/);
  });

  it('paper type, darkness, toner save, copies', () => {
    expect(mapMediaType('Card')).toBe('Cardstock');
    expect(mapMediaType('thin')).toBe('Tissue');
    expect(mapMediaType('Label')).toBe('Label');
    const w: string[] = [];
    expect(mapMediaType('Glossy', w)).toBe('Plain');
    expect(w[0]).toMatch(/Glossy/);
    expect([mapDarkness('1'), mapDarkness('3'), mapDarkness('5'), mapDarkness(undefined), mapDarkness('dark')]).toEqual([0, 2, 4, 2, 4]);
    expect(pantumPlan(prof({ pageSize: 'A6', darkness: '4', driverOptions: { TonerMode: 'True' } }), A6)).toMatchObject({ tonerSave: true, darkness: 0 });
    expect(pantumPlan(prof({ pageSize: 'A6', copies: 3, collate: true }), A6)).toMatchObject({ copies: 3, collate: true });
  });

  it('the editor sees the usb-direct driver options like the station reports them', () => {
    expect(darknessKey(PANTUM_DIRECT_OPTIONS)).toBe('Density');
    expect(pageSizeChoices(PANTUM_DIRECT_OPTIONS)).toContain('Custom');
    expect(validateProfile(prof({ pageSize: 'A6', mediaType: 'Label', darkness: '4' }), PANTUM_DIRECT_OPTIONS)).toEqual([]);
  });
});

describe('usb-direct job (render → place on sheet → encode → decode)', () => {
  it('encodes a real A6 badge on synthetic stock exactly as profiled', async () => {
    const fonts = await loadDefaultFonts();
    const t = getBuiltinTemplate('a6-portrait')!;
    const page = renderBadge(t, { code: 'ORB-00042', first: 'Anita', last: 'Rao', company: 'Saffron Hospitality', category: 'VIP' }, { fonts, dpi: 600, printerMarginMm: 5, context: { eventName: 'Orbit Summit' } });
    expect([page.width, page.height]).toEqual([2480, 3496]);
    const t0 = performance.now();
    const r = buildPantumJob(page, A6, prof({ pageSize: 'A6', mediaType: 'Card', darkness: '5', copies: 2 }));
    const ms = performance.now() - t0;
    const d = decodePantumJob(r.job);
    expect(d.pages).toHaveLength(1);
    expect(d.pages[0]).toMatchObject({ paperCode: 0x13, mediaTypeCode: 4, heavyMedia: 1, copies: 2 });
    expect(d.density).toBe(4);
    expect(d.jobOwner).toBe('orbit-kiosk');
    expect(d.unknownBytes).toBe(0);
    expect(r.job.length).toBeLessThan(400_000);
    expect(ms).toBeLessThan(2000);
  }, 20000);

  it('places a smaller page centred on the sheet and turns landscape pages', () => {
    const page = { width: 100, height: 50, data: new Uint8Array(100 * 50).fill(0) };
    const sheet = placeOnSheet(page, { width: 25.4, height: 50.8 }, 100); // 100 × 200 px portrait sheet
    expect([sheet.width, sheet.height]).toEqual([100, 200]);
    // rotated to 50 × 100 and centred: x 25..74, y 50..149 black
    expect(sheet.data[0]).toBe(255);
    expect(sheet.data[60 * 100 + 30]).toBe(0);
    expect(sheet.data[60 * 100 + 10]).toBe(255);
    expect(sheet.data[160 * 100 + 30]).toBe(255);
    const same = { width: 100, height: 200, data: new Uint8Array(20000) };
    expect(placeOnSheet(same, { width: 25.4, height: 50.8 }, 100)).toBe(same);
  });
});

describe('WebUSB helpers', () => {
  it('explains when WebUSB is not usable', () => {
    expect(usbAvailability({ usb: {} } as unknown as Navigator, false)).toMatchObject({ ok: false, reason: 'insecure' });
    expect(usbAvailability({} as Navigator, true)).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(usbAvailability({ usb: {} } as unknown as Navigator, true)).toEqual({ ok: true });
  });
  it('maps port status and errors to staff-friendly text', () => {
    expect(blockingProblem({ paperEmpty: true, selected: true, error: true })).toMatch(/Out of paper/);
    expect(blockingProblem({ paperEmpty: false, selected: true, error: false })).toBeNull();
    expect(blockingProblem(null)).toBeNull();
    expect(usbErrorMessage(Object.assign(new Error('x'), { name: 'NotFoundError' }))).toBe('No printer was chosen.');
    expect(usbErrorMessage(new Error('Unable to claim interface'))).toMatch(/in use/);
    expect(usbErrorMessage(Object.assign(new Error('transfer error'), { name: 'NetworkError' }))).toMatch(/disconnected/);
  });
});
