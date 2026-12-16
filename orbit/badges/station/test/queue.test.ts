/** Print job lifecycle end-to-end: station → (render, encode) → fake Pantum IPP printer / fake CUPS queue. */
import { FakeIppPrinter } from '@orbit/badge-core/node';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PORTS, startStation, type TestStation, waitFor } from './helpers.ts';

type Job = { id: string; state: string; error: string | null; message: string | null; attempts: number; copies: number };

async function waitJob(t: TestStation, id: string, states = ['done', 'failed', 'canceled'], timeoutMs = 10_000): Promise<Job> {
  return waitFor(async () => {
    const j = (await t.req<Job>('GET', `/api/jobs/${id}`, { token: t.staff })).body;
    return states.includes(j.state) ? j : null;
  }, timeoutMs);
}

async function walkup(t: TestStation, first = 'Priya', last = 'Raghunathan') {
  const r = await t.req('POST', '/api/attendees', { token: t.staff, body: { first, last, company: 'Northwind Traders', category: 'Speaker' } });
  expect(r.status).toBe(201);
  return r.body.attendee as { id: string; code: string };
}

describe('print queue with a driverless IPP printer', () => {
  let t: TestStation;
  let printer: FakeIppPrinter;
  let printerId: string;

  beforeEach(async () => {
    printer = await FakeIppPrinter.start({ port: PORTS.printer, host: '127.0.0.1', formats: 'both', processingMs: 80 });
    t = await startStation();
    const add = await t.req('POST', '/api/printers', { token: t.staff, body: { backend: 'ipp', uri: printer.uri, makeDefault: true } });
    expect(add.status).toBe(201);
    printerId = add.body.id;
    expect(add.body).toMatchObject({ backend: 'ipp', isDefault: true });
    expect(add.body.resolutions).toContain(300);
  });
  afterEach(async () => {
    await t.close();
    await printer.close();
  });

  it('renders, sends with copies, tracks the job to done and marks the badge printed', async () => {
    const a = await walkup(t);
    const p = await t.req('POST', '/api/print', { token: t.staff, body: { attendeeId: a.id, copies: 2 } });
    expect(p.status).toBe(202);
    expect(p.body.job.state).toBe('queued');
    const job = await waitJob(t, p.body.job.id);
    expect(job).toMatchObject({ state: 'done', error: null, message: 'Printed', copies: 2 });
    expect(printer.jobs).toHaveLength(1);
    const fj = printer.jobs[0]!;
    expect(fj.jobAttributes.copies).toBe(2);
    expect(fj.pages).toHaveLength(1);
    // A6 at 300 dpi, full media page
    expect([fj.pages[0]!.width, fj.pages[0]!.height]).toEqual([1240, 1748]);
    expect(fj.name).toMatch(/^Badge /);
    const att = (await t.req('GET', `/api/attendees/${a.id}`, { token: t.kiosk })).body;
    expect(att.printedCount).toBe(1);
    // kiosk cannot self-reprint
    const again = await t.req('POST', '/api/print', { token: t.kiosk, body: { attendeeId: a.id } });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('already-printed');
  });

  it('retries with backoff while the printer is busy, then prints', async () => {
    printer.setBusy(2);
    const a = await walkup(t);
    const p = await t.req('POST', '/api/print', { token: t.kiosk, body: { attendeeId: a.id } });
    const messages = new Set<string>();
    const job = await waitFor(async () => {
      const j = (await t.req<Job>('GET', `/api/jobs/${p.body.job.id}`, { token: t.staff })).body;
      if (j.message) messages.add(j.message);
      return j.state === 'done' || j.state === 'failed' ? j : null;
    }, 10_000, 5);
    expect(job.state).toBe('done');
    expect(job.attempts).toBe(3);
    expect([...messages].some((m) => /busy.*Retrying/i.test(m))).toBe(true);
    expect(printer.jobs).toHaveLength(1);
  });

  it('fails fast with a human message when out of paper, then Retry prints', async () => {
    printer.setMediaEmpty(true);
    await t.station.printers.refreshStatus(printerId);
    const a = await walkup(t);
    const p = await t.req('POST', '/api/print', { token: t.kiosk, body: { attendeeId: a.id } });
    const failed = await waitJob(t, p.body.job.id);
    expect(failed.state).toBe('failed');
    expect(failed.error).toMatch(/out of paper/i);
    expect(printer.jobs).toHaveLength(0);

    printer.setMediaEmpty(false);
    const r = await t.req('POST', `/api/jobs/${p.body.job.id}/retry`, { token: t.kiosk });
    expect(r.status).toBe(200);
    expect((await waitJob(t, p.body.job.id)).state).toBe('done');
    expect(printer.jobs).toHaveLength(1);
    // only failed/canceled jobs can be retried
    expect((await t.req('POST', `/api/jobs/${p.body.job.id}/retry`, { token: t.kiosk })).status).toBe(409);
  });

  it('prints a test page and a calibration page through the same queue', async () => {
    const tp = await t.req('POST', `/api/printers/${printerId}/test`, { token: t.staff, body: {} });
    expect(tp.status).toBe(202);
    expect((await waitJob(t, tp.body.job.id)).state).toBe('done');
    const prof = await t.req('POST', '/api/media-profiles', { token: t.staff, body: { name: 'A4 4-up synthetic', pageSize: 'A4', mediaType: 'Thick', inputSlot: 'Manual', offsetXmm: 1.5 } });
    expect(prof.status).toBe(201);
    const cal = await t.req('POST', `/api/printers/${printerId}/calibration-page`, { token: t.staff, body: { profileId: prof.body.id, template: 'a4-4up' } });
    expect((await waitJob(t, cal.body.job.id)).state).toBe('done');
    expect(printer.jobs).toHaveLength(2);
    const calJob = printer.jobs[1]!;
    expect([calJob.pages[0]!.width, calJob.pages[0]!.height]).toEqual([2480, 3508]); // A4 @ 300 dpi
    const mc = calJob.jobAttributes['media-col'] as Record<string, unknown>;
    expect(mc['media-type']).toBe('stationery-heavyweight');
    expect(mc['media-source']).toBe('manual');
  });
});

describe('print queue with the CUPS backend (fake Pantum BP2310 USB queue)', () => {
  let t: TestStation;
  beforeEach(async () => {
    t = await startStation();
  });
  afterEach(async () => {
    await t.close();
  });

  it('prints a badge as a PDF with the media profile as lp -o options', async () => {
    const add = await t.req('POST', '/api/printers', { token: t.staff, body: { backend: 'cups', queue: 'Pantum_BP2310', makeDefault: true } });
    expect(add.status).toBe(201);
    expect(add.body.device).toMatchObject({ manufacturer: 'Pantum' });
    const opts = await t.req('GET', `/api/printers/${add.body.id}/options`, { token: t.staff });
    expect(opts.body.options.map((o: { key: string }) => o.key)).toEqual(expect.arrayContaining(['PageSize', 'MediaType', 'InputSlot', 'TonerDarkness']));
    // driver validation against the live option list
    const bad = await t.req('POST', '/api/media-profiles', { token: t.staff, body: { name: 'x', printerId: add.body.id, mediaType: 'Glossy' } });
    expect(bad.status).toBe(400);
    expect(bad.body.errors[0]).toMatch(/MediaType=Glossy/);
    const prof = await t.req('POST', '/api/media-profiles', {
      token: t.staff,
      body: { name: 'Non-tear A6', printerId: add.body.id, pageSize: 'A6', mediaType: 'Thick', inputSlot: 'Manual', darkness: '4', copies: 1 },
    });
    expect(prof.status).toBe(201);
    expect(prof.body.cupsOptions).toMatchObject({ PageSize: 'A6', MediaType: 'Thick', InputSlot: 'Manual', TonerDarkness: '4', 'fit-to-page': 'false' });
    await t.req('PUT', '/api/settings', { token: t.staff, body: { defaultProfileId: prof.body.id } });

    const a = await walkup(t, 'Ann', 'Lee');
    const p = await t.req('POST', '/api/print', { token: t.kiosk, body: { attendeeId: a.id } });
    const job = await waitJob(t, p.body.job.id);
    expect(job.error).toBeNull();
    expect(job.state).toBe('done');
    const spool = join(t.cupsDir, 'spool');
    const pdf = readdirSync(spool).find((f) => f.endsWith('.pdf'))!;
    expect(readFileSync(join(spool, pdf)).subarray(0, 5).toString()).toBe('%PDF-');
    const lpOpts = readFileSync(join(spool, pdf.replace('.pdf', '.options')), 'utf8');
    for (const o of ['PageSize=A6', 'MediaType=Thick', 'InputSlot=Manual', 'TonerDarkness=4', 'scaling=100']) expect(lpOpts).toContain(o);
  });

  it('fails with the printer message when CUPS reports the printer stopped', async () => {
    const add = await t.req('POST', '/api/printers', { token: t.staff, body: { backend: 'cups', queue: 'Pantum_BP2310', makeDefault: true } });
    expect(add.status).toBe(201);
    writeFileSync(join(t.cupsDir, 'alerts'), 'media-empty-error');
    writeFileSync(join(t.cupsDir, 'message'), 'Out of paper');
    const a = await walkup(t, 'Ann', 'Lee');
    const p = await t.req('POST', '/api/print', { token: t.kiosk, body: { attendeeId: a.id } });
    const job = await waitJob(t, p.body.job.id);
    expect(job.state).toBe('failed');
    expect(job.error).toMatch(/out of paper/i);
    expect(existsSync(join(t.cupsDir, 'spool')) ? readdirSync(join(t.cupsDir, 'spool')).filter((f) => f.endsWith('.pdf')) : []).toHaveLength(0);
  });
});

describe('print queue persistence', () => {
  it('never re-sends a job interrupted while sending; resumes jobs interrupted while rendering', async () => {
    const t1 = await startStation({ keepDir: true });
    const dir = t1.dir;
    const a = await walkup(t1);
    await t1.station.queue.stop();
    // simulate a crash mid-job
    const db = t1.station.db;
    const now = new Date().toISOString();
    const vp = t1.station.printers.defaultPrinter()!;
    db.run(
      "INSERT INTO print_jobs(id, attendee_id, template, state, printer, attempts, created_at, updated_at, kind, copies) VALUES('j-send', ?, 'a6-portrait', 'sending', ?, 0, ?, ?, 'badge', 1)",
      a.id,
      vp.id,
      now,
      now,
    );
    db.run(
      "INSERT INTO print_jobs(id, attendee_id, template, state, printer, attempts, created_at, updated_at, kind, copies) VALUES('j-render', ?, 'a6-portrait', 'rendering', ?, 0, ?, ?, 'badge', 1)",
      a.id,
      vp.id,
      now,
      now,
    );
    await t1.close();
    const t2 = await startStation({ dir });
    try {
      const sent = (await t2.req('GET', '/api/jobs/j-send', { token: t2.staff })).body;
      expect(sent.state).toBe('failed');
      expect(sent.error).toMatch(/restarted while sending/);
      expect((await waitJob(t2, 'j-render')).state).toBe('done');
      // virtual printer wrote the PNG
      expect(readdirSync(join(dir, 'virtual-printer')).some((f) => f.startsWith('j-render'))).toBe(true);
    } finally {
      await t2.close();
    }
  });
});
