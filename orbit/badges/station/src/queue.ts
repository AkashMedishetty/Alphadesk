/**
 * Print queue: persisted jobs, one serial worker per printer.
 * queued → rendering (core, at the printer's dpi, media profile + calibration) → sending (status pre-check, submit)
 * → printing (poll job state) → done | failed. Busy / unreachable printers are retried with exponential backoff;
 * out of paper, jams, open covers and empty toner fail fast with a message staff can act on (then Retry).
 */
import type { FontSet, GrayBitmap } from '@orbit/badge-core';
import { type AttendeeRecord, type Attendees, toCoreAttendee } from './attendees.ts';
import type { Db } from './db.ts';
import type { EventBus } from './events.ts';
import { HttpError } from './http.ts';
import type { Logger } from './log.ts';
import type { MediaProfile, MediaProfiles } from './media.ts';
import { blockingProblem, type PrintBackend, PrintError } from './printers/backend.ts';
import type { PrinterRecord, Printers } from './printers/registry.ts';
import { decodeLogo, type JobKind, renderJob } from './render.ts';
import type { Settings } from './settings.ts';
import type { Templates } from './templates.ts';
import { errorMessage, newId, nowIso, parseJson, sleep } from './util.ts';
import type { Webhooks } from './webhooks.ts';

export type JobState = 'queued' | 'rendering' | 'sending' | 'printing' | 'done' | 'failed' | 'canceled';

export interface JobRecord {
  id: string;
  kind: JobKind;
  state: JobState;
  attendeeId: string | null;
  attendee: { id: string; code: string; first: string; last: string; company?: string } | null;
  attendeeIds: string[];
  template: string;
  printerId: string | null;
  profileId: string | null;
  copies: number;
  slot: number | null;
  requestId: string | null;
  externalId: string | null;
  attempts: number;
  error: string | null;
  message: string | null;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

interface Row {
  id: string;
  attendee_id: string | null;
  template: string;
  state: JobState;
  printer: string | null;
  ipp_job_id: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  kind: JobKind;
  copies: number;
  profile_id: string | null;
  slot: number | null;
  request_id: string | null;
  message: string | null;
  meta: string | null;
  next_attempt_at: string | null;
  finished_at: string | null;
}

interface JobMeta {
  attendeeIds?: string[];
  warnings?: string[];
  errorCode?: string;
}

export interface EnqueueInput {
  kind?: JobKind;
  attendeeId?: string;
  attendeeIds?: string[];
  template?: string;
  printerId?: string;
  profileId?: string;
  copies?: number;
  slot?: number;
  requestId?: string;
}

export interface QueueTiming {
  /** Job-state poll interval (ms). Default 1000. */
  pollMs: number;
  /** First retry delay for busy/unreachable printers (ms). Default 2000, doubling. */
  retryBaseMs: number;
  /** Attempts before a retryable failure becomes final. Default 5. */
  maxAttempts: number;
  /** How long a job may sit "held" (out of paper…) at the printer before we cancel it (ms). Default 5 min. */
  heldTimeoutMs: number;
  /** Overall limit for a job at the printer (ms). Default 10 min. */
  jobTimeoutMs: number;
}

export const DEFAULT_TIMING: QueueTiming = { pollMs: 1000, retryBaseMs: 2000, maxAttempts: 5, heldTimeoutMs: 5 * 60_000, jobTimeoutMs: 10 * 60_000 };

export interface QueueDeps {
  db: Db;
  attendees: Attendees;
  printers: Printers;
  profiles: MediaProfiles;
  templates: Templates;
  settings: Settings;
  bus: EventBus;
  webhooks: Webhooks;
  log: Logger;
  fonts: () => FontSet;
  timing?: Partial<QueueTiming>;
}

const TERMINAL: JobState[] = ['done', 'failed', 'canceled'];

function heldMessage(reasons: string[], fallback?: string): string {
  const has = (k: string) => reasons.some((r) => r === k || r.startsWith(`${k}-`));
  if (has('media-empty') || has('media-needed')) return 'Out of paper — load paper to continue';
  if (has('media-jam')) return 'Paper jam — clear it to continue';
  if (has('door-open') || has('cover-open')) return 'Printer cover open — close it to continue';
  if (has('toner-empty')) return 'Toner empty — replace the cartridge to continue';
  return fallback || 'Waiting for the printer';
}

export class PrintQueue {
  private readonly t: QueueTiming;
  private workers = new Map<string, Promise<void>>();
  private wakeTimers = new Map<string, NodeJS.Timeout>();
  private stopped = true;
  private logoCache: { src: string | null; bmp: GrayBitmap | null } = { src: null, bmp: null };

  private d: QueueDeps;

  constructor(d: QueueDeps) {
    this.d = d;
    this.t = { ...DEFAULT_TIMING, ...d.timing };
  }

  // ---- reads ---------------------------------------------------------------------------------

  private toRecord(r: Row): JobRecord {
    const meta = parseJson<JobMeta>(r.meta, {});
    const a = r.attendee_id ? this.d.attendees.get(r.attendee_id) : undefined;
    return {
      id: r.id,
      kind: r.kind,
      state: r.state,
      attendeeId: r.attendee_id,
      attendee: a ? { id: a.id, code: a.code, first: a.first, last: a.last, company: a.company } : null,
      attendeeIds: meta.attendeeIds ?? (r.attendee_id ? [r.attendee_id] : []),
      template: r.template,
      printerId: r.printer,
      profileId: r.profile_id,
      copies: Number(r.copies),
      slot: r.slot === null ? null : Number(r.slot),
      requestId: r.request_id,
      externalId: r.ipp_job_id,
      attempts: Number(r.attempts),
      error: r.error,
      message: r.message,
      warnings: meta.warnings ?? [],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      finishedAt: r.finished_at,
    };
  }

  get(id: string): JobRecord | undefined {
    const r = this.d.db.get<Row>('SELECT * FROM print_jobs WHERE id = ?', id);
    return r ? this.toRecord(r) : undefined;
  }

  require(id: string): JobRecord {
    const j = this.get(id);
    if (!j) throw new HttpError(404, 'job not found');
    return j;
  }

  getByRequestId(requestId: string): JobRecord | undefined {
    const r = this.d.db.get<Row>('SELECT * FROM print_jobs WHERE request_id = ?', requestId);
    return r ? this.toRecord(r) : undefined;
  }

  list(o: { limit?: number; state?: string; attendeeId?: string; active?: boolean } = {}): JobRecord[] {
    const where: string[] = [];
    const args: string[] = [];
    if (o.state) {
      where.push('state = ?');
      args.push(o.state);
    }
    if (o.active) where.push("state NOT IN ('done','failed','canceled')");
    if (o.attendeeId) {
      where.push('attendee_id = ?');
      args.push(o.attendeeId);
    }
    const limit = Math.max(1, Math.min(500, o.limit ?? 50));
    const sql = `SELECT * FROM print_jobs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ${limit}`;
    return this.d.db.all<Row>(sql, ...args).map((r) => this.toRecord(r));
  }

  stats(): { queued: number; active: number; done: number; failed: number } {
    const r = this.d.db.get<{ queued: number; active: number; done: number; failed: number }>(
      `SELECT SUM(state = 'queued') AS queued, SUM(state IN ('queued','rendering','sending','printing')) AS active,
              SUM(state = 'done') AS done, SUM(state = 'failed') AS failed FROM print_jobs`,
    );
    return { queued: Number(r?.queued ?? 0), active: Number(r?.active ?? 0), done: Number(r?.done ?? 0), failed: Number(r?.failed ?? 0) };
  }

  // ---- writes --------------------------------------------------------------------------------

  /** Queue a job. Idempotent by `requestId`: a repeat returns the original job (`duplicate: true`). */
  enqueue(input: EnqueueInput): { job: JobRecord; duplicate: boolean } {
    if (input.requestId) {
      const existing = this.getByRequestId(input.requestId);
      if (existing) return { job: existing, duplicate: true };
    }
    const kind: JobKind = input.kind ?? 'badge';
    const template = input.template || this.d.settings.get('defaultTemplate');
    this.d.templates.require(template);
    const printer = input.printerId ? this.d.printers.require(input.printerId) : this.d.printers.defaultPrinter();
    if (!printer) throw new HttpError(409, 'No printer configured — add one in Printer setup.');
    const profileId = input.profileId ?? this.d.settings.get('defaultProfileId') ?? null;
    const profile = profileId ? this.d.profiles.get(profileId) : undefined;
    if (input.profileId && !profile) throw new HttpError(404, 'media profile not found');
    let attendeeId: string | null = null;
    let attendeeIds: string[] | undefined;
    if (kind === 'badge') {
      if (!input.attendeeId || !this.d.attendees.get(input.attendeeId)) throw new HttpError(404, 'attendee not found');
      attendeeId = input.attendeeId;
    } else if (kind === 'batch') {
      attendeeIds = (input.attendeeIds ?? []).filter((id) => this.d.attendees.get(id));
      if (attendeeIds.length === 0) throw new HttpError(400, 'no valid attendees for the batch');
      if (attendeeIds.length > 1000) throw new HttpError(400, 'batch too large (max 1000 per job)');
    }
    const copies = Math.max(1, Math.min(20, Math.round(input.copies ?? profile?.copies ?? 1)));
    const id = newId();
    const now = nowIso();
    try {
      this.d.db.run(
        `INSERT INTO print_jobs(id, attendee_id, template, state, printer, attempts, created_at, updated_at, kind, copies, profile_id, slot, request_id, meta)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        attendeeId,
        template,
        'queued',
        printer.id,
        0,
        now,
        now,
        kind,
        copies,
        profile?.id ?? null,
        input.slot ?? null,
        input.requestId ?? null,
        JSON.stringify(attendeeIds ? { attendeeIds } : {}),
      );
    } catch (e) {
      // lost a race on request_id
      if (input.requestId && /UNIQUE/i.test(errorMessage(e))) {
        const existing = this.getByRequestId(input.requestId);
        if (existing) return { job: existing, duplicate: true };
      }
      throw e;
    }
    const job = this.require(id);
    this.changed(job);
    if (kind === 'badge' || kind === 'batch') this.d.webhooks.emit('print.queued', { attendee: this.attendeePayload(job), job: this.jobPayload(job), requestId: job.requestId });
    this.kick(printer.id);
    return { job, duplicate: false };
  }

  retry(id: string): JobRecord {
    const j = this.require(id);
    if (!['failed', 'canceled'].includes(j.state)) throw new HttpError(409, `job is ${j.state}; only failed or canceled jobs can be retried`);
    const printer = j.printerId && this.d.printers.get(j.printerId) ? j.printerId : this.d.printers.defaultPrinter()?.id;
    if (!printer) throw new HttpError(409, 'No printer configured');
    this.d.db.run(
      "UPDATE print_jobs SET state = 'queued', attempts = 0, error = NULL, message = 'Retrying', ipp_job_id = NULL, next_attempt_at = NULL, finished_at = NULL, printer = ?, updated_at = ? WHERE id = ?",
      printer,
      nowIso(),
      id,
    );
    const job = this.require(id);
    this.changed(job);
    this.kick(printer);
    return job;
  }

  async cancel(id: string): Promise<JobRecord> {
    const j = this.require(id);
    if (TERMINAL.includes(j.state)) return j;
    if (j.externalId && j.printerId) {
      const p = this.d.printers.get(j.printerId);
      if (p) await this.d.printers.backendFor(p).cancel(j.externalId).catch(() => undefined);
    }
    this.update(id, { state: 'canceled', message: 'Canceled', finished_at: nowIso() });
    return this.require(id);
  }

  // ---- worker --------------------------------------------------------------------------------

  start(): void {
    this.stopped = false;
    // jobs interrupted by a restart: never re-send something that may already have reached the printer
    const interrupted = this.d.db.all<Row>("SELECT * FROM print_jobs WHERE state IN ('rendering','sending')");
    for (const r of interrupted) {
      if (r.state === 'rendering') this.update(r.id, { state: 'queued', message: 'Resuming after restart' });
      else
        this.update(r.id, {
          state: 'failed',
          error: 'The station restarted while sending this badge. Check the printer tray; press Retry if no badge came out.',
          finished_at: nowIso(),
        });
    }
    const printers = this.d.db.all<{ printer: string }>("SELECT DISTINCT printer FROM print_jobs WHERE state IN ('queued','printing') AND printer IS NOT NULL");
    for (const p of printers) this.kick(p.printer);
  }

  async stop(waitMs = 10_000): Promise<void> {
    this.stopped = true;
    for (const t of this.wakeTimers.values()) clearTimeout(t);
    this.wakeTimers.clear();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((r) => {
      timer = setTimeout(r, waitMs);
      timer.unref();
    });
    try {
      await Promise.race([Promise.allSettled([...this.workers.values()]), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Make sure the printer's worker is running. */
  kick(printerId: string): void {
    if (this.stopped || this.workers.has(printerId)) return;
    const w = this.runWorker(printerId).finally(() => {
      this.workers.delete(printerId);
    });
    this.workers.set(printerId, w);
  }

  /** Resolves when no worker is active (tests). */
  async idle(timeoutMs = 15_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (this.workers.size > 0 && Date.now() < until) await Promise.allSettled([...this.workers.values()]);
  }

  private async runWorker(printerId: string): Promise<void> {
    while (!this.stopped) {
      // resume jobs already at the printer first, then the oldest due job
      const row =
        this.d.db.get<Row>("SELECT * FROM print_jobs WHERE printer = ? AND state = 'printing' ORDER BY created_at LIMIT 1", printerId) ??
        this.d.db.get<Row>(
          "SELECT * FROM print_jobs WHERE printer = ? AND state = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at, id LIMIT 1",
          printerId,
          nowIso(),
        );
      if (!row) {
        const next = this.d.db.get<{ at: string }>(
          "SELECT MIN(next_attempt_at) AS at FROM print_jobs WHERE printer = ? AND state = 'queued' AND next_attempt_at IS NOT NULL",
          printerId,
        );
        if (next?.at) this.scheduleWake(printerId, new Date(next.at).getTime() - Date.now());
        return;
      }
      try {
        await this.process(row);
      } catch (e) {
        this.d.log.error('print worker error', { job: row.id, error: errorMessage(e) });
        this.fail(row.id, `Unexpected error: ${errorMessage(e)}`);
      }
    }
  }

  private scheduleWake(printerId: string, ms: number): void {
    const old = this.wakeTimers.get(printerId);
    if (old) clearTimeout(old);
    const t = setTimeout(() => {
      this.wakeTimers.delete(printerId);
      this.kick(printerId);
    }, Math.max(10, ms));
    t.unref();
    this.wakeTimers.set(printerId, t);
  }

  private fonts(): FontSet {
    return this.d.fonts();
  }

  private logo(): GrayBitmap | null {
    const src = this.d.settings.get('logoPng');
    if (src !== this.logoCache.src) this.logoCache = { src, bmp: decodeLogo(src) };
    return this.logoCache.bmp;
  }

  private context() {
    const s = this.d.settings;
    return { eventName: s.get('eventName') || undefined, eventDate: s.get('eventDate') || undefined, venue: s.get('venue') || undefined, backText: s.get('backText') || undefined };
  }

  private async process(row: Row): Promise<void> {
    const printer = row.printer ? this.d.printers.get(row.printer) : undefined;
    if (!printer) return this.fail(row.id, 'The printer for this job was removed. Press Retry to use the default printer.');
    const backend = this.d.printers.backendFor(printer);
    if (row.state === 'printing' && row.ipp_job_id) return this.track(row.id, backend, row.ipp_job_id, Date.parse(row.updated_at));

    const profile = row.profile_id ? (this.d.profiles.get(row.profile_id) ?? null) : null;
    const attempts = Number(row.attempts);
    try {
      // 1. render
      this.update(row.id, { state: 'rendering', message: 'Preparing badge' });
      const plan = await backend.renderPlan(profile, this.d.settings.get('renderDpi'));
      const rendered = this.render(row, profile, plan.dpi, plan.marginsMm, printer);
      // 2. pre-check + send
      this.update(row.id, { state: 'sending', message: `Sending to ${printer.name}` });
      const status = await backend.status();
      const problem = blockingProblem(status);
      if (problem) throw new PrintError(problem.message, { retryable: problem.code === 'offline' || problem.code === 'not-accepting', code: problem.code });
      const { externalId } = await backend.submit({
        pages: rendered.pages,
        dpi: plan.dpi,
        format: plan.format,
        page: rendered.page,
        profile,
        copies: Number(row.copies),
        jobName: this.jobName(row),
        jobId: row.id,
      });
      this.update(row.id, { state: 'printing', ipp_job_id: externalId, attempts: attempts + 1, message: 'Printing' });
      // 3. wait for the printer
      await this.track(row.id, backend, externalId, Date.now());
    } catch (e) {
      const pe = e instanceof PrintError ? e : new PrintError(errorMessage(e));
      if (pe.retryable && attempts + 1 < this.t.maxAttempts && !this.stopped) {
        const delay = this.t.retryBaseMs * 2 ** attempts;
        this.update(row.id, {
          state: 'queued',
          attempts: attempts + 1,
          message: `${pe.message} Retrying in ${Math.max(1, Math.round(delay / 1000))} s (attempt ${attempts + 2} of ${this.t.maxAttempts}).`,
          next_attempt_at: new Date(Date.now() + delay).toISOString(),
        });
        this.d.log.info('print retry scheduled', { job: row.id, attempt: attempts + 1, delayMs: delay, reason: pe.message });
        return;
      }
      this.fail(row.id, pe.message, pe.code, attempts + 1);
    }
  }

  private render(row: Row, profile: MediaProfile | null, dpi: number, printerMarginMm: number | undefined, printer: PrinterRecord) {
    const template = this.d.templates.require(row.template);
    const meta = parseJson<JobMeta>(row.meta, {});
    let attendees: AttendeeRecord[] = [];
    if (row.kind === 'badge') {
      const a = row.attendee_id ? this.d.attendees.get(row.attendee_id) : undefined;
      if (!a) throw new PrintError('This attendee no longer exists.');
      attendees = [a];
    } else if (row.kind === 'batch') {
      attendees = (meta.attendeeIds ?? []).map((id) => this.d.attendees.get(id)).filter((a): a is AttendeeRecord => !!a);
      if (attendees.length === 0) throw new PrintError('None of the batch attendees exist any more.');
    }
    const out = renderJob(
      {
        kind: row.kind,
        template,
        attendees: attendees.map(toCoreAttendee),
        slot: row.slot ?? undefined,
        profile,
        dpi,
        printerMarginMm,
        printerName: printer.name,
        context: this.context(),
        logo: this.logo(),
      },
      this.fonts(),
    );
    if (out.warnings.length) this.d.db.run('UPDATE print_jobs SET meta = ? WHERE id = ?', JSON.stringify({ ...meta, warnings: out.warnings }), row.id);
    return out;
  }

  private jobName(row: Row): string {
    if (row.kind === 'test') return 'Orbit test page';
    if (row.kind === 'calibration') return 'Orbit calibration page';
    if (row.kind === 'batch') return `Orbit badges (${parseJson<JobMeta>(row.meta, {}).attendeeIds?.length ?? 0})`;
    const a = row.attendee_id ? this.d.attendees.get(row.attendee_id) : undefined;
    return a ? `Badge ${a.code} ${a.first} ${a.last}`.trim() : 'Badge';
  }

  private async track(id: string, backend: PrintBackend, externalId: string, startedAt: number): Promise<void> {
    let heldSince: number | null = null;
    let lastMsg = '';
    let errors = 0;
    for (;;) {
      if (this.stopped) return; // resumed on next start
      const cur = this.d.db.get<{ state: JobState }>('SELECT state FROM print_jobs WHERE id = ?', id);
      if (!cur || cur.state !== 'printing') return; // canceled by staff meanwhile
      let st;
      try {
        st = await backend.jobState(externalId);
        errors = 0;
      } catch (e) {
        if (++errors >= 10) return this.fail(id, `Lost contact with the printer while printing: ${errorMessage(e)}`);
        await sleep(this.t.pollMs);
        continue;
      }
      if (st.state === 'done') return this.complete(id);
      if (st.state === 'failed' || st.state === 'canceled') return this.fail(id, st.message ?? `Printer ${st.state} the job`, st.state);
      if (st.state === 'held') {
        heldSince ??= Date.now();
        const msg = heldMessage(st.reasons, st.message);
        if (msg !== lastMsg) {
          this.update(id, { message: msg });
          lastMsg = msg;
        }
        if (Date.now() - heldSince > this.t.heldTimeoutMs) {
          await backend.cancel(externalId).catch(() => undefined);
          return this.fail(id, `${msg.replace(/ to continue$/, '')}. The job was canceled — fix the printer, then press Retry.`, 'held-timeout');
        }
      } else {
        heldSince = null;
        const msg = st.state === 'pending' ? 'Waiting in the printer queue' : 'Printing';
        if (msg !== lastMsg) {
          this.update(id, { message: msg });
          lastMsg = msg;
        }
      }
      if (Date.now() - startedAt > this.t.jobTimeoutMs) {
        await backend.cancel(externalId).catch(() => undefined);
        return this.fail(id, 'The printer did not finish the job in time. Check the printer, then press Retry.', 'timeout');
      }
      await sleep(this.t.pollMs);
    }
  }

  private complete(id: string): void {
    this.update(id, { state: 'done', message: 'Printed', error: null, finished_at: nowIso() });
    const job = this.require(id);
    const ids = job.kind === 'badge' ? (job.attendeeId ? [job.attendeeId] : []) : job.kind === 'batch' ? job.attendeeIds : [];
    for (const aid of ids) {
      const a = this.d.attendees.markPrinted(aid);
      if (a) this.d.bus.emit('attendee', a);
    }
    if (job.kind === 'badge' || job.kind === 'batch') this.d.webhooks.emit('print.done', { attendee: this.attendeePayload(job), job: this.jobPayload(job), requestId: job.requestId });
    this.d.bus.emit('stats', this.statsSnapshot());
  }

  private fail(id: string, message: string, code?: string, attempts?: number): void {
    const patch: Record<string, string | number | null> = { state: 'failed', error: message, message: null, finished_at: nowIso(), next_attempt_at: null };
    if (attempts !== undefined) patch.attempts = attempts;
    this.update(id, patch);
    const job = this.require(id);
    this.d.log.warn('print job failed', { job: id, code, message });
    if (job.kind === 'badge' || job.kind === 'batch') this.d.webhooks.emit('print.failed', { attendee: this.attendeePayload(job), job: this.jobPayload(job), requestId: job.requestId });
  }

  private update(id: string, patch: Record<string, string | number | null>): void {
    const keys = Object.keys(patch);
    this.d.db.run(`UPDATE print_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => patch[k]!), nowIso(), id);
    const job = this.get(id);
    if (job) this.changed(job);
  }

  private changed(job: JobRecord): void {
    this.d.bus.emit('job', job);
  }

  statsSnapshot() {
    return { ...this.d.attendees.stats(), queue: this.stats() };
  }

  private attendeePayload(job: JobRecord): unknown {
    if (job.kind === 'batch') return null;
    return job.attendeeId ? (this.d.attendees.get(job.attendeeId) ?? null) : null;
  }

  jobPayload(job: JobRecord): Record<string, unknown> {
    return {
      id: job.id,
      kind: job.kind,
      state: job.state,
      template: job.template,
      copies: job.copies,
      attendeeIds: job.attendeeIds,
      error: job.error,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    };
  }
}
