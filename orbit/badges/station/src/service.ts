/** Domain operations shared by the REST routes, the v1 integration API and source sync. */
import { type AttendeeInput, type AttendeeRecord, type Attendees, cleanInput, normaliseCode } from './attendees.ts';
import type { EventBus } from './events.ts';
import { HttpError } from './http.ts';
import type { JobRecord, PrintQueue } from './queue.ts';
import type { Settings } from './settings.ts';
import type { Webhooks } from './webhooks.ts';

export interface PrintRequestBody {
  code?: unknown;
  attendee?: unknown;
  template?: unknown;
  profileId?: unknown;
  printerId?: unknown;
  copies?: unknown;
  requestId?: unknown;
  slot?: unknown;
}

const optString = (v: unknown, key: string, max = 128): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string') throw new HttpError(400, `${key} must be a string`);
  return v.trim().slice(0, max) || undefined;
};

export class StationService {
  private attendees: Attendees;
  private queue: PrintQueue;
  private bus: EventBus;
  private webhooks: Webhooks;
  private settings: Settings;

  constructor(
    attendees: Attendees,
    queue: PrintQueue,
    bus: EventBus,
    webhooks: Webhooks,
    settings: Settings) {
    this.attendees = attendees;
    this.queue = queue;
    this.bus = bus;
    this.webhooks = webhooks;
    this.settings = settings;
  }

  emitStats(): void {
    this.bus.emit('stats', this.queue.statsSnapshot());
  }

  /** Idempotent check-in by id or code. Optionally queue a badge (first check-in only, unless `reprint`). */
  checkIn(body: { id?: unknown; code?: unknown; print?: unknown; template?: unknown; reprint?: unknown }): {
    attendee: AttendeeRecord;
    alreadyCheckedIn: boolean;
    checkedInAt: string;
    job: JobRecord | null;
  } {
    const a = this.attendees.find(body);
    if (!a) throw new HttpError(404, 'No attendee with that code. Ask staff, or register as a walk-up.');
    const { record, alreadyCheckedIn } = this.attendees.checkIn(a.id);
    if (!alreadyCheckedIn) {
      this.bus.emit('attendee', record);
      this.webhooks.emit('checkin', { attendee: record });
      this.emitStats();
    }
    const wantPrint = body.print === true || (body.print === undefined && this.settings.get('autoPrintOnCheckin'));
    let job: JobRecord | null = null;
    if (wantPrint && (!alreadyCheckedIn || body.reprint === true || record.printedCount === 0)) {
      job = this.queue.enqueue({ attendeeId: record.id, template: optString(body.template, 'template') }).job;
    }
    return { attendee: record, alreadyCheckedIn, checkedInAt: record.checkedInAt!, job };
  }

  /** Walk-up registration: generates a code unless one is given. */
  register(body: Record<string, unknown>): { attendee: AttendeeRecord; job: JobRecord | null; checkedIn: boolean } {
    const input = cleanInput(body);
    if (!input.first && !input.last) throw new HttpError(400, 'first or last name is required');
    if (input.code && this.attendees.getByCode(input.code)) throw new HttpError(409, `code ${input.code} is already registered`);
    input.code ??= this.attendees.newCode(this.settings.get('walkupPrefix'));
    let { record } = this.attendees.upsert(input, 'walkup');
    this.bus.emit('attendee', record);
    this.webhooks.emit('registered', { attendee: record });
    let checkedIn = false;
    if (body.checkIn !== false) {
      record = this.attendees.checkIn(record.id).record;
      checkedIn = true;
    }
    const job = body.print === true ? this.queue.enqueue({ attendeeId: record.id, template: optString(body.template, 'template') }).job : null;
    this.emitStats();
    return { attendee: record, job, checkedIn };
  }

  update(id: string, body: Record<string, unknown>): AttendeeRecord {
    const res = this.attendees.update(id, cleanInput(body));
    if (res.changed) {
      this.bus.emit('attendee', res.record);
      this.webhooks.emit('attendee.updated', { attendee: res.record });
    }
    return res.record;
  }

  /**
   * Print for the integration API / print-request pull: attendee by `code` or inline `attendee` (upserted),
   * idempotent by `requestId`.
   */
  printRequest(body: PrintRequestBody, source: string): { job: JobRecord; attendee: AttendeeRecord; duplicate: boolean; created: boolean } {
    const requestId = optString(body.requestId, 'requestId', 128);
    if (requestId) {
      const existing = this.queue.getByRequestId(requestId);
      if (existing) {
        const a = existing.attendeeId ? this.attendees.get(existing.attendeeId) : undefined;
        if (a) return { job: existing, attendee: a, duplicate: true, created: false };
      }
    }
    let attendee: AttendeeRecord | undefined;
    let created = false;
    if (body.attendee && typeof body.attendee === 'object') {
      const input: AttendeeInput = cleanInput(body.attendee as Record<string, unknown>);
      input.code ??= normaliseCode(body.code);
      if (!input.code) throw new HttpError(400, 'attendee.code (or code) is required');
      const r = this.attendees.upsert(input, source);
      attendee = r.record;
      created = r.created;
      if (r.created) this.webhooks.emit('registered', { attendee });
      else if (r.changed) this.webhooks.emit('attendee.updated', { attendee });
      if (r.changed) this.bus.emit('attendee', attendee);
    } else {
      const code = normaliseCode(body.code);
      if (!code) throw new HttpError(400, 'code or attendee is required');
      attendee = this.attendees.getByCode(code);
      if (!attendee) throw new HttpError(404, `no attendee with code ${code}`);
    }
    const copies = body.copies === undefined ? undefined : Number(body.copies);
    if (copies !== undefined && (!Number.isInteger(copies) || copies < 1 || copies > 20)) throw new HttpError(400, 'copies must be 1-20');
    const slot = body.slot === undefined ? undefined : Number(body.slot);
    const { job, duplicate } = this.queue.enqueue({
      attendeeId: attendee.id,
      template: optString(body.template, 'template', 64),
      profileId: optString(body.profileId, 'profileId', 64),
      printerId: optString(body.printerId, 'printerId', 64),
      copies,
      slot: Number.isInteger(slot) ? slot : undefined,
      requestId,
    });
    if (created) this.emitStats();
    return { job, attendee, duplicate, created };
  }
}
