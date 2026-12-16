import { createBitmap } from '@orbit/badge-core';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normaliseProfile } from '../src/media.ts';
import {
  CupsBackend,
  cupsSetup,
  discoverCups,
  parseDeviceId,
  parseLpinfo,
  parseLpoptions,
  parseLpstatJobs,
  parseLpstatP,
  parseLpstatV,
  parseRequestId,
} from '../src/printers/cups.ts';
import { createExec } from '../src/printers/exec.ts';
import { fakeCupsExec, tempDir } from './helpers.ts';

describe('CUPS output parsers', () => {
  it('parses lpoptions -l', () => {
    const o = parseLpoptions('PageSize/Media Size: *A4 A5 A6 Custom.WIDTHxHEIGHT\nTonerDarkness/Toner Darkness: 1 2 *3 4 5\nDuplex: *None DuplexNoTumble\n\n');
    expect(o).toEqual([
      { key: 'PageSize', label: 'Media Size', choices: ['A4', 'A5', 'A6', 'Custom.WIDTHxHEIGHT'], default: 'A4' },
      { key: 'TonerDarkness', label: 'Toner Darkness', choices: ['1', '2', '3', '4', '5'], default: '3' },
      { key: 'Duplex', label: 'Duplex', choices: ['None', 'DuplexNoTumble'], default: 'None' },
    ]);
  });

  it('parses lpstat -v / request ids / job lists', () => {
    expect(parseLpstatV('device for Pantum_BP2310: usb://Pantum/BP2310%20Series?serial=TEST123\ndevice for PDF: cups-pdf:/\n')).toEqual([
      { queue: 'Pantum_BP2310', uri: 'usb://Pantum/BP2310%20Series?serial=TEST123' },
      { queue: 'PDF', uri: 'cups-pdf:/' },
    ]);
    expect(parseRequestId('request id is Pantum_BP2310-42 (1 file(s))\n')).toBe('Pantum_BP2310-42');
    expect(parseRequestId('lp: error')).toBeNull();
    expect(parseLpstatJobs('Pantum_BP2310-42   orbit  12345   Wed\nPantum_BP2310-43 orbit 1 Wed\n')).toEqual(['Pantum_BP2310-42', 'Pantum_BP2310-43']);
  });

  it('parses lpinfo in both formats and IEEE-1284 ids', () => {
    expect(parseLpinfo('network socket\ndirect usb://Pantum/BP2310%20Series?serial=X\n')).toEqual([{ cls: 'direct', uri: 'usb://Pantum/BP2310%20Series?serial=X' }]);
    const l = parseLpinfo('Device: uri = usb://Pantum/BP2310\n        class = direct\n        make-and-model = Pantum BP2310 Series\n        device-id = MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;\n');
    expect(l[0]).toMatchObject({ uri: 'usb://Pantum/BP2310', cls: 'direct', makeAndModel: 'Pantum BP2310 Series' });
    const id = parseDeviceId(l[0]!.deviceId!);
    expect(id).toMatchObject({ manufacturer: 'Pantum', model: 'BP2310 Series', commandSet: ['GDI', 'PJL'], driverlessHint: false });
    expect(parseDeviceId('MANUFACTURER:HP;COMMAND SET:PJL,PCL,URF,PWG;MODEL:M15w;').driverlessHint).toBe(true);
  });

  it('parses lpstat -l -p states and alerts', () => {
    const idle = parseLpstatP('printer Q is idle.  enabled since X\n\tForm mounted:\n\tAlerts: none\n', 'Q');
    expect(idle).toMatchObject({ state: 'idle', summary: 'Ready', hasError: false, message: undefined });
    const empty = parseLpstatP('printer Q disabled since X -\n\tOut of paper.\n\tAlerts: media-empty-error media-needed-error\n', 'Q');
    expect(empty).toMatchObject({ state: 'stopped', summary: 'Out of paper', mediaEmpty: true, hasError: true, message: 'Out of paper.' });
    expect(parseLpstatP('printer Q now printing Q-3.  enabled\n\tAlerts: toner-low-warning\n', 'Q')).toMatchObject({ state: 'processing', tonerLow: true, summary: 'Printing' });
    expect(parseLpstatP('', 'Q')).toMatchObject({ state: 'offline' });
  });
});

describe('CUPS backend with fake Pantum BP2310 shims', () => {
  let td: ReturnType<typeof tempDir>;
  let state: string;
  let backend: CupsBackend;
  beforeEach(() => {
    td = tempDir();
    state = join(td.dir, 'cups');
    mkdirSync(state, { recursive: true });
    backend = new CupsBackend({ queue: 'Pantum_BP2310', exec: fakeCupsExec(state), spoolDir: join(td.dir, 'spool') });
  });
  afterEach(() => td.cleanup());

  it('discovers the queue, the USB device and its IEEE-1284 id', async () => {
    const d = await discoverCups(fakeCupsExec(state), () => []);
    expect(d.available).toBe(true);
    expect(d.queues).toEqual([{ queue: 'Pantum_BP2310', uri: 'usb://Pantum/BP2310%20Series?serial=TEST123', usb: true, pantum: true }]);
    expect(d.usbDevices).toHaveLength(1);
    expect(d.usbDevices[0]).toMatchObject({ hasQueue: true, makeAndModel: 'Pantum BP2310 Series', id: { manufacturer: 'Pantum', commandSet: ['GDI', 'PJL'] } });
    expect(d.usbDevices[0]!.setupCommand).toContain("lpadmin -p Pantum_BP2310 -E -v 'usb://Pantum/BP2310%20Series?serial=TEST123'");
  });

  it('reports CUPS as unavailable when the tools are missing', async () => {
    const d = await discoverCups(createExec({ PATH: '/nonexistent' }), () => []);
    expect(d).toMatchObject({ available: false, queues: [] });
  });

  it('probes live driver options, device id and resolutions', async () => {
    const p = await backend.probe();
    expect(p.driverOptions.map((o) => o.key)).toEqual(['PageSize', 'MediaType', 'InputSlot', 'Resolution', 'TonerDarkness', 'TonerSave']);
    expect(p.resolutions).toEqual([600, 1200]);
    expect(p.deviceId).toContain('MDL:BP2310 Series');
    expect(p.makeAndModel).toBe('Pantum BP2310 Series');
    expect(p.status).toMatchObject({ state: 'idle', summary: 'Ready' });
    expect(await backend.renderPlan(normaliseProfile({ name: 'x', resolution: '1200dpi' }) as never, 300)).toMatchObject({ dpi: 600 });
  });

  it('submits a PDF with copies and every driver option, then reports completion', async () => {
    const profile = { id: 'p', createdAt: '', updatedAt: '', ...normaliseProfile({ name: 'Synthetic', pageSize: 'A6', mediaType: 'Thick', inputSlot: 'Manual', darkness: '5' }) };
    const page = createBitmap(124, 175);
    const { externalId } = await backend.submit({ pages: [page], dpi: 30, page: { width: 105, height: 148, media: 'iso_a6_105x148mm' }, profile, copies: 3, jobName: 'Badge X1 Ann Lee', jobId: 'job1' });
    expect(externalId).toBe('Pantum_BP2310-42');
    const opts = readFileSync(join(state, 'spool', `${externalId}.options`), 'utf8').trim().split('\n');
    expect(opts).toEqual([
      'copies=3',
      'title=Badge X1 Ann Lee',
      'fit-to-page=false',
      'scaling=100',
      'print-scaling=none',
      'PageSize=A6',
      'MediaType=Thick',
      'InputSlot=Manual',
      'TonerDarkness=5',
      'collate=true',
    ]);
    expect(readFileSync(join(state, 'spool', `${externalId}.pdf`)).subarray(0, 8).toString()).toBe('%PDF-1.4');
    expect(existsSync(join(td.dir, 'spool', 'job1.pdf'))).toBe(false); // temp file cleaned up
    expect(await backend.jobState(externalId)).toMatchObject({ state: 'done' });
  });

  it('reports held jobs while the printer is out of paper, and cancels', async () => {
    writeFileSync(join(state, 'hold'), '');
    writeFileSync(join(state, 'alerts'), 'media-empty-error');
    const { externalId } = await backend.submit({ pages: [createBitmap(10, 10)], dpi: 30, page: { width: 105, height: 148, media: 'iso_a6_105x148mm' }, profile: null, copies: 1, jobName: 'B', jobId: 'j2' });
    const opts = readFileSync(join(state, 'spool', `${externalId}.options`), 'utf8');
    expect(opts).toContain('PageSize=A6'); // no profile: page size matched to the driver's named size
    expect(await backend.jobState(externalId)).toMatchObject({ state: 'held', reasons: ['media-empty-error'] });
    expect((await backend.status()).mediaEmpty).toBe(true);
    await backend.cancel(externalId);
    expect(readFileSync(join(state, 'canceled'), 'utf8').trim()).toBe(externalId);
    expect(await backend.jobState(externalId)).toMatchObject({ state: 'done' });
  });

  it('turns lp failures into PrintErrors', async () => {
    writeFileSync(join(state, 'lp-fail'), 'lp: Unable to connect to server: Connection refused');
    await expect(
      backend.submit({ pages: [createBitmap(10, 10)], dpi: 30, page: { width: 105, height: 148, media: 'x' }, profile: null, copies: 1, jobName: 'B', jobId: 'j3' }),
    ).rejects.toMatchObject({ name: 'PrintError', retryable: true });
    expect(readdirSync(join(td.dir, 'spool'))).toEqual([]);
  });

  it('creates a queue with lpadmin, or returns the command when not permitted', async () => {
    const exec = fakeCupsExec(state);
    const ok = await cupsSetup(exec, { queue: 'Pantum_BP2310', deviceUri: 'usb://Pantum/BP2310%20Series?serial=TEST123', ppd: '/usr/share/ppd/Pantum/Pantum-BP2300-Series.ppd' });
    expect(ok.ok).toBe(true);
    expect(readFileSync(join(state, 'lpadmin.log'), 'utf8').trim()).toBe(
      '-p Pantum_BP2310 -E -v usb://Pantum/BP2310%20Series?serial=TEST123 -P /usr/share/ppd/Pantum/Pantum-BP2300-Series.ppd -o printer-is-shared=false',
    );
    writeFileSync(join(state, 'lpadmin-denied'), '');
    const denied = await cupsSetup(exec, { queue: 'Pantum_BP2310', deviceUri: 'usb://Pantum/BP2310', model: 'everywhere' });
    expect(denied).toMatchObject({ ok: false, output: 'lpadmin: Forbidden' });
    expect(denied.command).toBe('sudo lpadmin -p Pantum_BP2310 -E -v usb://Pantum/BP2310 -m everywhere -o printer-is-shared=false');
    await expect(cupsSetup(exec, { queue: 'bad name; rm', deviceUri: 'usb://x' })).rejects.toThrow(/queue name/);
  });
});
