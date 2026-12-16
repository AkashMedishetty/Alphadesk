import { createBitmap } from '@orbit/badge-core';
import * as drvCore from '@orbit/pantum-driver';
import * as drvNode from '@orbit/pantum-driver/node';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normaliseProfile } from '../src/media.ts';
import { PrintError } from '../src/printers/backend.ts';
import {
  customLimitsMm,
  mapDarkness,
  mapMediaType,
  mapPageSize,
  type PantumDriver,
  profileToPantumOptions,
  usbDirectDriverOptions,
  usbErrorToPrintError,
  UsbDirectBackend,
  validateUsbDevicePath,
} from '../src/printers/usb-direct.ts';
import { startStation, type TestStation, tempDir, waitFor } from './helpers.ts';

const drv = { ...drvCore, ...drvNode } as PantumDriver;
const DEVICE_ID = 'MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 series;CLS:PRINTER;DES:Pantum BP2310 series;';

const profile = (o: Record<string, unknown>) => ({ ...normaliseProfile({ name: 'p', ...o }), id: 'x', createdAt: '', updatedAt: '' });

/** Fake Linux usblp: /sys/class/usbmisc/lp0/device/ieee1284_id + a regular file standing in for /dev/usb/lp0. */
function fakeUsb(root: string, o: { deviceId?: string; withDevice?: boolean } = {}) {
  const sysRoot = join(root, 'sys');
  const devRoot = join(root, 'dev-usb');
  mkdirSync(join(sysRoot, 'lp0', 'device'), { recursive: true });
  mkdirSync(devRoot, { recursive: true });
  writeFileSync(join(sysRoot, 'lp0', 'device', 'ieee1284_id'), o.deviceId ?? DEVICE_ID);
  if (o.withDevice !== false) writeFileSync(join(devRoot, 'lp0'), '');
  return { sysRoot, devRoot, device: join(devRoot, 'lp0') };
}

describe('usb-direct media profile mapping', () => {
  it('maps page sizes per the driver README (B5 → ISOB5, 4x6 and custom → mm)', () => {
    expect(mapPageSize(drv, { width: 105, height: 148 }, profile({ pageSize: 'A6' }))).toBe('A6');
    expect(mapPageSize(drv, { width: 210, height: 297 }, profile({ pageSize: 'a4' }))).toBe('A4');
    expect(mapPageSize(drv, { width: 176, height: 250 }, profile({ pageSize: 'B5' }))).toBe('ISOB5');
    expect(mapPageSize(drv, { width: 101.6, height: 152.4 }, profile({ pageSize: '4x6' }))).toEqual({ widthMm: 101.6, heightMm: 152.4 });
    expect(mapPageSize(drv, { width: 100, height: 200 }, profile({ pageSize: 'Custom', customWmm: 100, customHmm: 200 }))).toEqual({ widthMm: 100, heightMm: 200 });
    // no profile: matched by dimensions (landscape too)
    expect(mapPageSize(drv, { width: 148, height: 105 }, null)).toBe('A6');
    expect(mapPageSize(drv, { width: 215.9, height: 279.4 }, null)).toBe('Letter');
  });

  it('rejects custom sizes outside the printer limits with a useful message', () => {
    const L = customLimitsMm(drv);
    expect(L.minW).toBeCloseTo(74.8, 1);
    expect(L.minH).toBeCloseTo(147.8, 1);
    expect(L.maxW).toBeCloseTo(218, 0);
    expect(L.maxH).toBeCloseTo(360, 0);
    expect(() => mapPageSize(drv, { width: 90, height: 120 }, profile({ pageSize: 'Custom', customWmm: 90, customHmm: 120 }))).toThrow(/outside what this printer accepts/);
  });

  it('maps media types, darkness and toner save', () => {
    expect(mapMediaType('Card')).toBe('Cardstock');
    expect(mapMediaType('thin')).toBe('Tissue');
    expect(mapMediaType('Labels')).toBe('Label');
    expect(mapMediaType('Thick')).toBe('Thick');
    expect(mapMediaType(null)).toBe('Plain');
    expect(() => mapMediaType('Glossy')).toThrow(PrintError);
    expect([mapDarkness('1'), mapDarkness('3'), mapDarkness('5'), mapDarkness('dark'), mapDarkness(null)]).toEqual([0, 2, 4, 4, 2]);
    const o = profileToPantumOptions(drv, profile({ pageSize: 'A6', mediaType: 'Card', darkness: '4', driverOptions: { TonerMode: 'True' }, collate: false }), { width: 105, height: 148 }, 3);
    expect(o).toMatchObject({ pageSize: 'A6', mediaType: 'Cardstock', darkness: 4, tonerSave: true, copies: 3, collate: false, origin: 'page' });
    // driver option Density wins over the profile's darkness field
    expect(profileToPantumOptions(drv, profile({ darkness: '4', driverOptions: { Density: '0' } }), { width: 105, height: 148 }, 1).darkness).toBe(0);
  });

  it('offers the driver options as editor dropdowns', () => {
    const opts = usbDirectDriverOptions(drv);
    const byKey = Object.fromEntries(opts.map((o) => [o.key, o]));
    expect(byKey.PageSize!.choices).toContain('ISOB5');
    expect(byKey.MediaType!.choices).toEqual(['Plain', 'Thick', 'Envelope', 'Transparency', 'Cardstock', 'Tissue', 'Label']);
    expect(byKey.Density!.choices).toEqual(['0', '2', '4']);
  });

  it('only accepts usblp device nodes (never an arbitrary file)', () => {
    expect(validateUsbDevicePath('/dev/usb/lp0')).toBe('/dev/usb/lp0');
    expect(validateUsbDevicePath('auto')).toBe('usblp:auto');
    expect(() => validateUsbDevicePath('/etc/passwd')).toThrow(/Not a USB printer device/);
    expect(() => validateUsbDevicePath('/dev/usb/../sda')).toThrow();
    expect(() => validateUsbDevicePath('/dev/usb/lp0x')).toThrow();
  });

  it('turns device errors into staff-friendly messages; never auto-retries after bytes were sent', () => {
    const err = (code: string) => Object.assign(new Error(code), { code });
    expect(usbErrorToPrintError(err('ENODEV'), '/dev/usb/lp0', false)).toMatchObject({ code: 'offline', retryable: true });
    expect(usbErrorToPrintError(err('EIO'), '/dev/usb/lp0', true)).toMatchObject({ code: 'usb-io', retryable: false });
    expect(usbErrorToPrintError(err('EBUSY'), '/dev/usb/lp0', false).message).toMatch(/another program/);
    expect(usbErrorToPrintError(err('EACCES'), '/dev/usb/lp0', false)).toMatchObject({ code: 'permission', retryable: false });
  });
});

describe('UsbDirectBackend on a fake usblp device', () => {
  let td: ReturnType<typeof tempDir>;
  beforeEach(() => {
    td = tempDir();
  });
  afterEach(() => td.cleanup());

  it('probes the device id, advertises 600 dpi and reports offline when the device node is gone', async () => {
    const usb = fakeUsb(td.dir);
    const b = new UsbDirectBackend({ uri: 'usblp:auto', ...usb });
    const p = await b.probe();
    expect(p.deviceId).toBe(DEVICE_ID);
    expect(p.makeAndModel).toBe('Pantum BP2310 series');
    expect(p.resolutions).toEqual([600]);
    expect(p.status).toMatchObject({ state: 'idle', acceptingJobs: true, offline: false });
    expect(await b.renderPlan()).toEqual({ dpi: 600, marginsMm: 5 });

    const fixed = new UsbDirectBackend({ uri: usb.device, ...usb });
    expect((await fixed.status()).offline).toBe(false);
    rmSync(usb.device);
    rmSync(join(usb.sysRoot, 'lp0'), { recursive: true });
    expect(await fixed.status()).toMatchObject({ state: 'offline', offline: true });
    await expect(fixed.submit({ pages: [createBitmap(10, 10)], dpi: 600, page: { width: 105, height: 148, media: 'iso_a6_105x148mm' }, profile: null, copies: 1, jobName: 'x', jobId: 'j' })).rejects.toMatchObject({
      code: 'offline',
      retryable: true,
    });
  });

  it('writes a Pantum job the decoder reads back with the profile settings', async () => {
    const usb = fakeUsb(td.dir);
    const b = new UsbDirectBackend({ uri: usb.device, ...usb });
    const page = createBitmap(2480, 3496); // A6 @ 600 dpi
    page.data.fill(0, 1000 * 2480, 1100 * 2480); // a black band
    const { externalId } = await b.submit({
      pages: [page],
      dpi: 600,
      page: { width: 105, height: 148, media: 'iso_a6_105x148mm' },
      profile: profile({ pageSize: 'A6', mediaType: 'Thick' }),
      copies: 2,
      jobName: 'Badge',
      jobId: 'j1',
    });
    expect(await b.jobState(externalId)).toMatchObject({ state: 'done' });
    const job = drv.decodePantumJob(new Uint8Array(readFileSync(usb.device)));
    expect(job.pages).toHaveLength(1);
    const A6 = drv.NAMED_SIZES.find((s) => s.name === 'A6')!;
    expect(job.pages[0]).toMatchObject({ paperCode: A6.code, mediaTypeCode: drv.MEDIA_TYPES.Thick.code, heavyMedia: 1, copies: 2 });
    expect(job.pages[0]!.dotCount).toBeGreaterThan(0);
  });

  it('refuses non-600-dpi pages', async () => {
    const usb = fakeUsb(td.dir);
    const b = new UsbDirectBackend({ uri: usb.device, ...usb });
    await expect(b.submit({ pages: [createBitmap(10, 10)], dpi: 300, page: { width: 105, height: 148, media: 'x' }, profile: null, copies: 1, jobName: 'x', jobId: 'j' })).rejects.toThrow(/600 dpi/);
  });

  it('maps a failing write after partial output to a non-retryable error', async () => {
    const usb = fakeUsb(td.dir);
    const b = new UsbDirectBackend({
      uri: usb.device,
      ...usb,
      openTransport: async () => ({
        async write(bytes: Uint8Array, onProgress?: (s: number, t: number) => void) {
          onProgress?.(1024, bytes.length);
          throw Object.assign(new Error('I/O error'), { code: 'EIO' });
        },
        async deviceId() {
          return null;
        },
        async close() {},
      }),
    });
    await expect(b.submit({ pages: [createBitmap(2480, 3496)], dpi: 600, page: { width: 105, height: 148, media: 'x' }, profile: null, copies: 1, jobName: 'x', jobId: 'j' })).rejects.toMatchObject({
      code: 'usb-io',
      retryable: false,
    });
  });
});

describe('station with the usb-direct backend', () => {
  let t: TestStation;
  let usb: ReturnType<typeof fakeUsb>;
  let td: ReturnType<typeof tempDir>;
  beforeEach(async () => {
    td = tempDir();
    usb = fakeUsb(td.dir);
    t = await startStation({ usb: { sysRoot: usb.sysRoot, devRoot: usb.devRoot } });
  });
  afterEach(async () => {
    await t.close();
    td.cleanup();
  });

  it('discovers the usblp printer, adds it, prints an A6 badge at 600 dpi to the device', async () => {
    const d = await t.req('POST', '/api/printers/discover', { token: t.staff, body: { timeoutMs: 500 } });
    expect(d.status).toBe(200);
    expect(d.body.usbDirect).toEqual([expect.objectContaining({ path: usb.device, model: 'BP2310 series', supported: true, commandSet: ['GDI', 'PJL'] })]);
    expect(d.body.recommendation).toMatch(/usb-direct/);

    expect((await t.req('POST', '/api/printers', { token: t.staff, body: { backend: 'usb-direct', uri: '/etc/passwd' } })).status).toBe(400);
    const add = await t.req('POST', '/api/printers', { token: t.staff, body: { backend: 'usb-direct', uri: usb.device, makeDefault: true } });
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({ backend: 'usb-direct', isDefault: true, resolutions: [600], device: expect.objectContaining({ model: 'BP2310 series' }) });

    const opts = await t.req('GET', `/api/printers/${add.body.id}/options`, { token: t.staff });
    expect(opts.body.options.find((o: { key: string }) => o.key === 'MediaType').choices).toContain('Cardstock');
    expect(opts.body.customLimitsMm.minW).toBeCloseTo(74.8, 1);

    const prof = await t.req('POST', '/api/media-profiles', { token: t.staff, body: { name: 'A6 card', printerId: add.body.id, pageSize: 'A6', mediaType: 'Cardstock', darkness: '4' } });
    expect(prof.status).toBe(201);
    expect(prof.body.driverErrors).toEqual([]);
    const bad = await t.req('POST', '/api/media-profiles', { token: t.staff, body: { name: 'bad', printerId: add.body.id, pageSize: 'A6', mediaType: 'Glossy' } });
    expect(bad.status).toBe(400);

    const w = await t.req('POST', '/api/attendees', { token: t.staff, body: { first: 'Ann', last: 'Lee', company: 'Adatum' } });
    const p = await t.req('POST', '/api/print', { token: t.staff, body: { attendeeId: w.body.attendee.id, profileId: prof.body.id } });
    expect(p.status).toBe(202);
    const job = await waitFor(async () => {
      const j = (await t.req('GET', `/api/jobs/${p.body.job.id}`, { token: t.staff })).body;
      return ['done', 'failed'].includes(j.state) ? j : null;
    });
    expect(job.error).toBeNull();
    expect(job.state).toBe('done');
    const decoded = drv.decodePantumJob(new Uint8Array(readFileSync(usb.device)));
    expect(decoded.pages).toHaveLength(1);
    expect(decoded.pages[0]).toMatchObject({ paperCode: drv.NAMED_SIZES.find((s) => s.name === 'A6')!.code, mediaTypeCode: drv.MEDIA_TYPES.Cardstock.code });
    expect(decoded.density).toBe(4);
    expect(decoded.pages[0]!.dotCount).toBeGreaterThan(0);
  });
});
