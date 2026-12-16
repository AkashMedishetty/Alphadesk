import { createBitmap, type GrayBitmap } from '@orbit/badge-core';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Db } from '../src/db.ts';
import {
  applyCalibration,
  cupsOptions,
  cupsPageSize,
  type DriverOption,
  ippMediaSource,
  ippMediaType,
  type MediaProfile,
  MediaProfiles,
  normaliseProfile,
  profilePage,
  validateDriverOptions,
} from '../src/media.ts';
import { parseLpoptions } from '../src/printers/cups.ts';
import { tempDir } from './helpers.ts';

const DRIVER: DriverOption[] = parseLpoptions(`PageSize/Media Size: *A4 A5 A6 B5 Letter Legal Custom.WIDTHxHEIGHT
MediaType/Paper Type: *Plain Thick Thin Transparency Label Envelope Card
InputSlot/Paper Source: *Auto Tray1 Manual
Resolution/Resolution: *600dpi 1200dpi
TonerDarkness/Toner Darkness: 1 2 *3 4 5
TonerSave/Toner Save: *Off On`);

function profile(o: Partial<MediaProfile> = {}): MediaProfile {
  return {
    id: 'p1',
    createdAt: '',
    updatedAt: '',
    ...normaliseProfile({ name: 'Synthetic A6', pageSize: 'A6', mediaType: 'Thick', inputSlot: 'Manual', darkness: '4', resolution: '600dpi' }),
    ...o,
  };
}

describe('media profiles → driver / IPP settings', () => {
  it('resolves named and custom page sizes', () => {
    expect(profilePage({ pageSize: 'a6', customWmm: null, customHmm: null })).toMatchObject({ width: 105, height: 148, media: 'iso_a6_105x148mm', custom: false });
    expect(profilePage({ pageSize: 'Custom', customWmm: 102, customHmm: 152.4 })).toMatchObject({ media: 'custom_102x152.4mm', custom: true });
    expect(profilePage({ pageSize: 'Custom.90x55mm', customWmm: null, customHmm: null })).toMatchObject({ width: 90, height: 55 });
    expect(() => profilePage({ pageSize: 'Custom', customWmm: null, customHmm: null })).toThrow(/customWmm/);
    expect(() => profilePage({ pageSize: 'A9', customWmm: null, customHmm: null })).toThrow(/unknown page size/);
  });

  it('maps a profile to lp -o options (no scaling, driver keys)', () => {
    const p = profile({ driverOptions: { TonerSave: 'Off' } });
    expect(cupsOptions(p, DRIVER)).toEqual({
      'fit-to-page': 'false',
      scaling: '100',
      'print-scaling': 'none',
      PageSize: 'A6',
      MediaType: 'Thick',
      InputSlot: 'Manual',
      Resolution: '600dpi',
      TonerDarkness: '4',
      collate: 'true',
      TonerSave: 'Off',
    });
    expect(cupsPageSize(profile({ pageSize: 'Custom', customWmm: 98, customHmm: 138 }), DRIVER)).toBe('Custom.98x138mm');
  });

  it('validates settings against the live driver option list', () => {
    expect(validateDriverOptions(profile(), DRIVER)).toEqual([]);
    const bad = profile({ mediaType: 'Glossy', driverOptions: { Duplex: 'DuplexNoTumble', TonerSave: 'Maybe' } });
    expect(validateDriverOptions(bad, DRIVER)).toEqual([
      'MediaType=Glossy: not one of Plain, Thick, Thin, Transparency, Label, Envelope, Card',
      'Duplex: the driver has no such option',
      'TonerSave=Maybe: not one of Off, On',
    ]);
    expect(validateDriverOptions(bad, [])).toEqual([]); // unknown driver → nothing to check
  });

  it('maps driver names to IPP media-type / media-source keywords', () => {
    expect(ippMediaType('Thick')).toBe('stationery-heavyweight');
    expect(ippMediaType('Card')).toBe('cardstock');
    expect(ippMediaType('Label')).toBe('labels');
    expect(ippMediaType(null)).toBeUndefined();
    expect(ippMediaSource('Manual')).toBe('manual');
    expect(ippMediaSource('Tray1')).toBe('tray-1');
    expect(ippMediaSource('Auto')).toBe('auto');
  });

  it('rejects unsafe or out-of-range values', () => {
    expect(() => normaliseProfile({ name: 'x', mediaType: 'Thick;rm -rf' })).toThrow(/mediaType/);
    expect(() => normaliseProfile({ name: 'x', driverOptions: { 'bad key': 'v' } })).toThrow(/invalid key/);
    expect(() => normaliseProfile({ name: 'x', offsetXmm: 99 })).toThrow(/offsetXmm/);
    expect(() => normaliseProfile({ name: 'x', scalePct: 10 })).toThrow(/scalePct/);
    expect(() => normaliseProfile({ pageSize: 'A4' })).toThrow(/name/);
  });
});

describe('calibration', () => {
  const dot = (w: number, h: number, x: number, y: number): GrayBitmap => {
    const b = createBitmap(w, h);
    b.data[y * w + x] = 0;
    return b;
  };
  const find = (b: GrayBitmap) => {
    const i = b.data.indexOf(0);
    return i < 0 ? null : { x: i % b.width, y: Math.floor(i / b.width) };
  };

  it('is a no-op at zero offset / 100% / same size', () => {
    const b = dot(100, 100, 10, 10);
    expect(applyCalibration(b, 254, {})).toBe(b);
  });

  it('shifts content by the offset in mm (10 dots per mm at 254 dpi)', () => {
    const out = applyCalibration(dot(100, 100, 10, 10), 254, { offsetXmm: 2, offsetYmm: -0.5 });
    expect(find(out)).toEqual({ x: 30, y: 5 });
  });

  it('scales about the page centre and places onto larger media', () => {
    const out = applyCalibration(dot(100, 100, 90, 50), 254, { scalePct: 50, mediaMm: { width: 20, height: 12 } });
    expect([out.width, out.height]).toEqual([200, 120]);
    // (90,50) → centre 50 + (40 * 0.5) = 70; area averaging keeps the dot (as gray) instead of dropping it
    const darkest = out.data.reduce((m, v) => Math.min(m, v), 255);
    expect(darkest).toBeLessThan(255);
    const i = out.data.indexOf(darkest);
    expect(Math.abs((i % out.width) - 70)).toBeLessThanOrEqual(1);
    expect(Math.abs(Math.floor(i / out.width) - 50)).toBeLessThanOrEqual(1);
    // outside the scaled page: paper white
    expect(out.data[119 * 200 + 199]).toBe(255);
  });

  it('keeps 1-dot lines when shrinking slightly (98%)', () => {
    const b = createBitmap(400, 400);
    for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x += 7) b.data[y * 400 + x] = 0;
    const out = applyCalibration(b, 254, { scalePct: 98 });
    // every source line still leaves a clearly dark column in a middle row
    const row = out.data.subarray(200 * 400, 201 * 400);
    let dark = 0;
    for (let x = 1; x < 400; x++) if (row[x]! < 128 && row[x - 1]! >= 128) dark++;
    expect(dark).toBeGreaterThanOrEqual(55);
  });

  it('rotates landscape output for portrait-fed media', () => {
    const out = applyCalibration(createBitmap(200, 100), 254, { orientation: 'landscape' });
    expect([out.width, out.height]).toEqual([100, 200]);
  });
});

describe('MediaProfiles repository', () => {
  let td: ReturnType<typeof tempDir>;
  let db: Db;
  let repo: MediaProfiles;
  beforeEach(() => {
    td = tempDir();
    db = new Db(join(td.dir, 'm.db'));
    repo = new MediaProfiles(db);
  });
  afterEach(() => {
    db.close();
    td.cleanup();
  });

  it('creates, updates partially and round-trips export → import (same name updates)', () => {
    const p = repo.create({ name: 'Non-tear synthetic · A4 4-up', pageSize: 'A4', mediaType: 'Label', inputSlot: 'Manual', offsetXmm: 1.5, driverOptions: { TonerSave: 'Off' } });
    expect(p).toMatchObject({ pageSize: 'A4', mediaType: 'Label', offsetXmm: 1.5, scalePct: 100, copies: 1, collate: true, driverOptions: { TonerSave: 'Off' } });
    const u = repo.update(p.id, { offsetYmm: -2, collate: false });
    expect(u).toMatchObject({ offsetXmm: 1.5, offsetYmm: -2, mediaType: 'Label', collate: false });
    const exported = repo.export(p.id);
    expect(exported).toMatchObject({ format: 'orbit-media-profile', version: 1, profile: { name: 'Non-tear synthetic · A4 4-up', offsetYmm: -2 } });
    expect((exported.profile as Record<string, unknown>).id).toBeUndefined();
    repo.update(p.id, { offsetYmm: 0 });
    const imp = repo.import(exported);
    expect(imp.updated).toHaveLength(1);
    expect(repo.get(p.id)!.offsetYmm).toBe(-2);
    const imp2 = repo.import([{ ...exported, profile: { ...(exported.profile as object), name: 'Copy' } }]);
    expect(imp2.created).toHaveLength(1);
    expect(repo.list().map((x) => x.name)).toEqual(['Copy', 'Non-tear synthetic · A4 4-up']);
    expect(() => repo.import({ format: 'something-else' })).toThrow(/unsupported format/);
    expect(repo.delete(p.id)).toBe(true);
  });
});
