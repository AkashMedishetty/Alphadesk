import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeIppPrinter } from '../src/node/fake-printer.ts';
import { IppClient, IppError } from '../src/ipp-client.ts';
import { chooseFormat, parsePrinterStatus } from '../src/printer.ts';
import { printPages } from '../src/job.ts';
import { renderBadge, renderSheet } from '../src/render.ts';
import { getBuiltinTemplate } from '../src/templates.ts';
import { bitmapsEqual } from '../src/bitmap.ts';
import { IppOp, IppStatus, attr } from '../src/ipp.ts';
import { decodePng } from '../src/png.ts';
import { readFileSync } from 'node:fs';
import { ctx, fonts, sample, scanQr } from './helpers.ts';

// Assigned test ports: 7390-7399
const PORTS = { both: 7390, pwg: 7391, urf: 7392, errors: 7393 };

describe.each([
  ['both', PORTS.both, 'image/pwg-raster'],
  ['pwg', PORTS.pwg, 'image/pwg-raster'],
  ['urf', PORTS.urf, 'image/urf'],
] as const)('Print-Job end-to-end against FakeIppPrinter (%s)', (formats, port, expectedFormat) => {
  let printer: FakeIppPrinter;
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), `orbit-fake-${formats}-`));
    printer = await FakeIppPrinter.start({ port, formats, outDir: dir });
  });
  afterAll(async () => {
    await printer.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('discovers capabilities, renders, encodes, prints and the decoded page is pixel-identical and scannable', async () => {
    const client = new IppClient({ uri: printer.uri, timeoutMs: 5000 });
    expect(client.httpUrl).toBe(`http://127.0.0.1:${port}/ipp/print`);
    const gpa = await client.getPrinterAttributes();
    expect(gpa.ok).toBe(true);
    const status = parsePrinterStatus(gpa.printerAttributes);
    expect(status).toMatchObject({ state: 'idle', makeAndModel: 'Pantum BP2310 Series', tonerPercent: 82, summary: 'Ready' });
    expect(status.marginsMm).toEqual({ top: 4.2, right: 4.2, bottom: 4.2, left: 4.2 });
    const choice = chooseFormat(gpa.printerAttributes);
    expect(choice).toMatchObject({ format: expectedFormat, dpi: 300 });

    const t = getBuiltinTemplate('a6-portrait')!;
    const page = renderBadge(t, sample, { fonts, dpi: choice.dpi, context: ctx, printerMarginMm: status.marginsMm ?? undefined });
    const res = await printPages(client, [page], { format: choice.format, dpi: choice.dpi, template: t, jobName: 'Badge Priya', quality: 4 });
    expect(res.jobId).toBeGreaterThan(100);
    expect(res.status).toBe(0);
    const final = await client.waitForJob(res.jobId, { intervalMs: 20, timeoutMs: 3000 });
    expect(final).toMatchObject({ stateName: 'completed', terminal: true, impressionsCompleted: 1 });

    const job = printer.jobs.at(-1)!;
    expect(job.format).toBe(expectedFormat);
    expect(job.name).toBe('Badge Priya');
    expect(job.jobAttributes['media-col']).toEqual({ 'media-size': { 'x-dimension': 10500, 'y-dimension': 14800 } });
    expect(job.jobAttributes['print-quality']).toBe(4);
    expect(job.pages).toHaveLength(1);
    expect(bitmapsEqual(job.pages[0]!, page)).toBe(true);
    expect(scanQr(job.pages[0]!)).toBe(sample.code);
    // PNG written by the virtual printer matches too
    expect(job.files).toHaveLength(1);
    expect(existsSync(job.files[0]!)).toBe(true);
    expect(bitmapsEqual(decodePng(new Uint8Array(readFileSync(job.files[0]!))), page)).toBe(true);
  });

  it('prints a multi-page 4-up batch with copies', async () => {
    const client = new IppClient({ uri: printer.uri });
    const t = getBuiltinTemplate('a4-4up')!;
    const people = Array.from({ length: 6 }, (_, i) => ({ ...sample, code: `ORB-${i}`, first: `Guest ${i + 1}` }));
    const pages = renderSheet(t, people, { fonts, dpi: 150, context: ctx });
    expect(pages).toHaveLength(2);
    const res = await printPages(client, pages, {
      format: expectedFormat,
      dpi: 150,
      template: t,
      copies: 2,
      useMediaCol: false,
    });
    const job = printer.jobs.find((j) => j.id === res.jobId)!;
    expect(job.pages).toHaveLength(2);
    expect(job.jobAttributes['copies']).toBe(2);
    expect(job.jobAttributes['media']).toBe('iso_a4_210x297mm');
    expect(bitmapsEqual(job.pages[1]!, pages[1]!)).toBe(true);
  });
});

describe('FakeIppPrinter error simulation', () => {
  let printer: FakeIppPrinter;
  let client: IppClient;
  const t = getBuiltinTemplate('a6-portrait')!;
  let page: ReturnType<typeof renderBadge>;
  beforeAll(async () => {
    printer = await FakeIppPrinter.start({ port: PORTS.errors, formats: 'both' });
    client = new IppClient({ uri: printer.uri, timeoutMs: 3000 });
    page = renderBadge(t, sample, { fonts, dpi: 100 });
  });
  afterEach(() => {
    printer.setBusy(false);
    printer.setMediaEmpty(false);
    printer.setAcceptingJobs(true);
    printer.setTonerLevel(82);
    printer.setExtraReasons([]);
  });
  afterAll(() => printer.close());
  const send = () => printPages(client, [page], { format: 'image/pwg-raster', dpi: 100, template: t });

  it('server-error-busy is a retryable IppError', async () => {
    printer.setBusy(1);
    const err = await send().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IppError);
    expect((err as IppError).statusName).toBe('server-error-busy');
    expect((err as IppError).retryable).toBe(true);
    // next attempt succeeds
    await expect(send()).resolves.toMatchObject({ jobStateName: 'completed' });
  });

  it('out of paper: printer stopped with media-empty, job waits, completes after reload', async () => {
    printer.setMediaEmpty(true);
    const st = parsePrinterStatus((await client.getPrinterAttributes()).printerAttributes);
    expect(st).toMatchObject({ state: 'stopped', mediaEmpty: true, summary: 'Out of paper', hasError: true });
    const res = await send();
    expect(res.jobStateName).toBe('processing-stopped');
    expect((await client.getJobAttributes(res.jobId)).stateName).toBe('processing-stopped');
    printer.setMediaEmpty(false);
    expect((await client.getJobAttributes(res.jobId)).stateName).toBe('completed');
  });

  it('toner low is reported via reasons and marker level', async () => {
    printer.setTonerLevel(7);
    const st = parsePrinterStatus((await client.getPrinterAttributes()).printerAttributes);
    expect(st).toMatchObject({ tonerLow: true, tonerPercent: 7, hasError: false, summary: 'Toner low (7%)' });
    expect(st.reasons.map((r) => r.raw)).toContain('toner-low-warning');
  });

  it('rejects unsupported formats, closed queues and garbage documents', async () => {
    await expect(client.printJob({ document: new Uint8Array([1]), format: 'application/pdf' })).rejects.toMatchObject({
      statusName: 'client-error-document-format-not-supported',
    });
    printer.setAcceptingJobs(false);
    await expect(send()).rejects.toMatchObject({ statusName: 'server-error-not-accepting-jobs', retryable: true });
    printer.setAcceptingJobs(true);
    await expect(client.printJob({ document: new TextEncoder().encode('RaS2garbage'), format: 'image/pwg-raster' })).rejects.toMatchObject({
      statusName: 'client-error-document-format-error',
      retryable: false,
    });
  });

  it('auto-detects application/octet-stream and reports ignored attributes', async () => {
    const doc = (await import('../src/urf.ts')).encodeUrf([page], { dpi: 100 });
    const r = await client.printJob({ document: doc, format: 'application/octet-stream', extra: [attr.keyword('finishings-col-x', 'staple')] });
    expect(r.statusName).toBe('successful-ok-ignored-or-substituted-attributes');
    expect(printer.jobs.find((j) => j.id === r.jobId)!.format).toBe('image/urf');
  });

  it('cancel, not-found and Get-Jobs-style lookups', async () => {
    const slow = await FakeIppPrinter.start({ port: 7394, processingMs: 5000 });
    try {
      const c = new IppClient({ uri: slow.uri });
      const r = await printPages(c, [page], { format: 'image/urf', dpi: 100, template: t });
      expect(r.jobStateName).toBe('processing');
      await c.cancelJob(r.jobId);
      expect((await c.getJobAttributes(r.jobId)).stateName).toBe('canceled');
      await expect(c.cancelJob(r.jobId)).rejects.toMatchObject({ statusName: 'client-error-not-possible' });
      await expect(c.getJobAttributes(9999)).rejects.toMatchObject({ statusName: 'client-error-not-found' });
      expect(slow.printerAttributes().find((a) => a.name === 'printer-state')!.values[0]).toBe(3);
    } finally {
      await slow.close();
    }
  });

  it('filters requested-attributes and validates required operation attributes', async () => {
    const r = await client.getPrinterAttributes(['printer-state', 'marker-levels']);
    expect(Object.keys(r.printer).sort()).toEqual(['marker-levels', 'printer-state']);
    // a request without attributes-charset / printer-uri is rejected with client-error-bad-request
    const { encodeIpp, decodeIpp } = await import('../src/ipp.ts');
    const raw = encodeIpp({ version: [2, 0], code: IppOp.GetPrinterAttributes, requestId: 5, groups: [{ tag: 'operation', attributes: [attr.keyword('x', 'y')] }] });
    const resp = await fetch(printer.url, { method: 'POST', headers: { 'content-type': 'application/ipp' }, body: Buffer.from(raw) });
    const decoded = decodeIpp(new Uint8Array(await resp.arrayBuffer()));
    expect(decoded.code).toBe(IppStatus.clientErrorBadRequest);
    expect(decoded.requestId).toBe(5);
    expect(printer.requestCounts.get(IppOp.GetPrinterAttributes)).toBeGreaterThan(0);
  });

  it('network errors and timeouts surface as retryable IppErrors', async () => {
    const dead = new IppClient({ uri: 'ipp://127.0.0.1:7399/ipp/print', timeoutMs: 1000 });
    await expect(dead.getPrinterAttributes()).rejects.toMatchObject({ code: 'network', retryable: true });
    const hang = new IppClient({
      uri: 'ipp://127.0.0.1:7398/ipp/print',
      timeoutMs: 50,
      fetch: (_u, init) =>
        new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted')))),
    });
    await expect(hang.getPrinterAttributes()).rejects.toMatchObject({ code: 'timeout', retryable: true });
  });

  it('falls back to IPP/1.1 when the printer rejects 2.0', async () => {
    let calls = 0;
    const client11 = new IppClient({
      uri: printer.uri,
      fetch: async (url, init) => {
        calls++;
        if (init.body[0] === 2) {
          const { encodeIpp } = await import('../src/ipp.ts');
          const body = encodeIpp({ version: [1, 1], code: 0x0503, requestId: 1, groups: [{ tag: 'operation', attributes: [] }] });
          return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer };
        }
        return fetch(url, init as RequestInit) as unknown as ReturnType<typeof fetch>;
      },
    });
    const r = await client11.getPrinterAttributes(['printer-state']);
    expect(r.ok).toBe(true);
    expect(r.message.version).toEqual([1, 1]);
    expect(calls).toBe(2);
  });
});
