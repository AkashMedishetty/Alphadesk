/**
 * Attendee repository (SQLite) + in-memory search index (prefix/token match on name, company, code, email).
 * The whole list lives in memory (20k attendees ≈ a few MB) so kiosk search never touches the DB.
 */
import type { Attendee } from '@orbit/badge-core';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import { newId, nowIso, parseJson, randomCode, str } from './util.ts';

export interface AttendeeRecord {
  id: string;
  code: string;
  first: string;
  last: string;
  company?: string;
  title?: string;
  category?: string;
  email?: string;
  phone?: string;
  extra?: Record<string, string | number | boolean | null>;
  checkedInAt: string | null;
  printedCount: number;
  lastPrintedAt: string | null;
  source: string;
  createdAt: string;
  updatedAt: string;
}

/** Fields accepted from clients / CSV / integrations. */
export interface AttendeeInput {
  code?: string;
  first?: string;
  last?: string;
  company?: string;
  title?: string;
  category?: string;
  email?: string;
  phone?: string;
  extra?: Record<string, unknown>;
}

const FIELDS = ['first', 'last', 'company', 'title', 'category', 'email', 'phone'] as const;
type Field = (typeof FIELDS)[number];

interface DbRow {
  id: string;
  code: string;
  first: string;
  last: string;
  company: string | null;
  title: string | null;
  category: string | null;
  email: string | null;
  phone: string | null;
  extra: string | null;
  checked_in_at: string | null;
  printed_count: number;
  last_printed_at: string | null;
  source: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function fromRow(r: DbRow): AttendeeRecord {
  const a: AttendeeRecord = {
    id: r.id,
    code: r.code,
    first: r.first,
    last: r.last,
    checkedInAt: r.checked_in_at,
    printedCount: Number(r.printed_count),
    lastPrintedAt: r.last_printed_at,
    source: r.source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  for (const f of ['company', 'title', 'category', 'email', 'phone'] as const) if (r[f]) a[f] = r[f]!;
  const extra = parseJson<Record<string, string | number | boolean | null> | null>(r.extra, null);
  if (extra && Object.keys(extra).length) a.extra = extra;
  return a;
}

/** Badge-core attendee shape for rendering. */
export function toCoreAttendee(a: AttendeeRecord): Attendee {
  return {
    code: a.code,
    first: a.first,
    last: a.last,
    company: a.company,
    title: a.title,
    category: a.category,
    email: a.email,
    phone: a.phone,
    extra: a.extra,
  };
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-/#]{0,63}$/;

export function normaliseCode(code: unknown): string | undefined {
  const s = str(code, 64);
  if (!s) return undefined;
  if (!CODE_RE.test(s)) throw new HttpError(400, `invalid attendee code "${s}" (1-64 chars: letters, digits, . _ : - / #)`);
  return s;
}

/** Validate + trim an input object. Returns only fields that were present. */
export function cleanInput(input: AttendeeInput | Record<string, unknown>): AttendeeInput {
  const src = input as Record<string, unknown>;
  const out: AttendeeInput = {};
  if (src.code !== undefined && src.code !== null && src.code !== '') out.code = normaliseCode(src.code);
  for (const f of FIELDS) {
    if (!(f in src)) continue;
    const v = src[f];
    if (v === null || v === undefined || v === '') out[f] = '';
    else {
      if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, `${f} must be a string`);
      out[f] = String(v).trim().slice(0, f === 'email' ? 254 : 200);
    }
  }
  if (out.email && !/^[^\s@]+@[^\s@]+$/.test(out.email)) throw new HttpError(400, 'email looks invalid');
  if (src.extra !== undefined && src.extra !== null) {
    if (typeof src.extra !== 'object' || Array.isArray(src.extra)) throw new HttpError(400, 'extra must be an object');
    const extra: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(src.extra as Record<string, unknown>).slice(0, 50)) {
      if (v === null || typeof v === 'number' || typeof v === 'boolean') extra[k.slice(0, 64)] = v;
      else extra[k.slice(0, 64)] = String(v).slice(0, 500);
    }
    out.extra = extra;
  }
  return out;
}

// ------------------------------------------------------------------------------------------
// Search index

export function normText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface IndexEntry {
  rec: AttendeeRecord;
  first: string[];
  last: string[];
  company: string[];
  code: string;
  codeTokens: string[];
  email: string;
  full: string;
  category: string;
  sort: string;
}

function indexEntry(rec: AttendeeRecord): IndexEntry {
  const first = normText(rec.first).split(' ').filter(Boolean);
  const last = normText(rec.last).split(' ').filter(Boolean);
  return {
    rec,
    first,
    last,
    company: normText(rec.company ?? '').split(' ').filter(Boolean),
    code: rec.code.toLowerCase(),
    codeTokens: normText(rec.code).split(' ').filter(Boolean),
    email: (rec.email ?? '').toLowerCase(),
    full: [...first, ...last].join(' '),
    category: (rec.category ?? '').toLowerCase(),
    sort: `${normText(rec.last)} ${normText(rec.first)} ${rec.code}`,
  };
}

const anyPrefix = (tokens: string[], q: string) => tokens.some((t) => t.startsWith(q));

export interface SearchOptions {
  q?: string;
  category?: string;
  checkedIn?: boolean;
  limit?: number;
  offset?: number;
}

export class AttendeeIndex {
  private entries = new Map<string, IndexEntry>();
  private byCode = new Map<string, string>();
  private sorted: IndexEntry[] | null = null;

  rebuild(records: AttendeeRecord[]): void {
    this.entries.clear();
    this.byCode.clear();
    for (const r of records) this.put(r);
    this.sorted = null;
  }

  put(rec: AttendeeRecord): void {
    const old = this.entries.get(rec.id);
    if (old && old.code !== rec.code.toLowerCase()) this.byCode.delete(old.code);
    const e = indexEntry(rec);
    this.entries.set(rec.id, e);
    this.byCode.set(e.code, rec.id);
    this.sorted = null;
  }

  remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.entries.delete(id);
    this.byCode.delete(e.code);
    this.sorted = null;
  }

  get(id: string): AttendeeRecord | undefined {
    return this.entries.get(id)?.rec;
  }

  getByCode(code: string): AttendeeRecord | undefined {
    const id = this.byCode.get(code.trim().toLowerCase());
    return id ? this.entries.get(id)?.rec : undefined;
  }

  get size(): number {
    return this.entries.size;
  }

  values(): IterableIterator<AttendeeRecord> {
    const it = this.entries.values();
    return (function* () {
      for (const e of it) yield e.rec;
    })();
  }

  private sortedEntries(): IndexEntry[] {
    if (!this.sorted) this.sorted = [...this.entries.values()].sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
    return this.sorted;
  }

  /**
   * Every query token must prefix-match a token of the first/last name, company, code or the e-mail.
   * An exact code match (scanned QR) always ranks first.
   */
  search(o: SearchOptions): { items: AttendeeRecord[]; total: number } {
    const limit = Math.max(1, Math.min(500, o.limit ?? 20));
    const offset = Math.max(0, o.offset ?? 0);
    const cat = o.category?.trim().toLowerCase();
    const rawQ = (o.q ?? '').trim();
    const q = normText(rawQ);
    const qTokens = q ? q.split(' ') : [];
    const rawLower = rawQ.toLowerCase();
    // only queries containing a digit are treated as (partial) attendee codes
    const looksLikeCode = rawLower.length >= 2 && /\d/.test(rawLower);
    const filterOk = (e: IndexEntry) =>
      (!cat || e.category === cat) && (o.checkedIn === undefined || (e.rec.checkedInAt !== null) === o.checkedIn);

    if (qTokens.length === 0) {
      const all = this.sortedEntries().filter(filterOk);
      return { items: all.slice(offset, offset + limit).map((e) => e.rec), total: all.length };
    }

    const hits: { e: IndexEntry; score: number }[] = [];
    for (const e of this.sortedEntries()) {
      if (!filterOk(e)) continue;
      let score = 0;
      if (e.code === rawLower) score += 1000;
      else if (looksLikeCode && e.code.startsWith(rawLower)) score += 60;
      let ok = true;
      for (const t of qTokens) {
        let s = 0;
        if (anyPrefix(e.first, t)) s = Math.max(s, e.first.includes(t) ? 35 : 30);
        if (anyPrefix(e.last, t)) s = Math.max(s, e.last.includes(t) ? 30 : 25);
        if (anyPrefix(e.codeTokens, t)) s = Math.max(s, 20);
        if (anyPrefix(e.company, t)) s = Math.max(s, 10);
        if (t.length >= 3 && e.email.startsWith(t)) s = Math.max(s, 8);
        if (s === 0) {
          ok = false;
          break;
        }
        score += s;
      }
      if (!ok && score < 60) continue;
      if (ok && qTokens.length > 1 && e.full.startsWith(q)) score += 50;
      hits.push({ e, score });
    }
    hits.sort((a, b) => b.score - a.score || (a.e.sort < b.e.sort ? -1 : a.e.sort > b.e.sort ? 1 : 0));
    return { items: hits.slice(offset, offset + limit).map((h) => h.e.rec), total: hits.length };
  }

  categories(): { category: string; count: number }[] {
    const m = new Map<string, { category: string; count: number }>();
    for (const e of this.entries.values()) {
      const c = e.rec.category;
      if (!c) continue;
      const k = c.toLowerCase();
      const cur = m.get(k);
      if (cur) cur.count++;
      else m.set(k, { category: c, count: 1 });
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  }
}

// ------------------------------------------------------------------------------------------
// Repository

export interface UpsertResult {
  record: AttendeeRecord;
  created: boolean;
  changed: boolean;
}

export class Attendees {
  readonly index = new AttendeeIndex();

  private db: Db;

  constructor(db: Db) {
    this.db = db;
    this.reload();
  }

  /** Rebuild the in-memory index from the DB. */
  reload(): void {
    const rows = this.db.all<DbRow>('SELECT * FROM attendees WHERE deleted_at IS NULL');
    this.index.rebuild(rows.map(fromRow));
  }

  get(id: string): AttendeeRecord | undefined {
    return this.index.get(id);
  }

  getByCode(code: string): AttendeeRecord | undefined {
    return this.index.getByCode(code);
  }

  /** Find by id or code. */
  find(ref: { id?: unknown; code?: unknown }): AttendeeRecord | undefined {
    if (typeof ref.id === 'string' && ref.id) return this.get(ref.id);
    if (typeof ref.code === 'string' && ref.code.trim()) return this.getByCode(ref.code);
    return undefined;
  }

  private load(id: string): AttendeeRecord {
    const r = this.db.get<DbRow>('SELECT * FROM attendees WHERE id = ?', id);
    if (!r) throw new HttpError(404, 'attendee not found');
    return fromRow(r);
  }

  /** Generate an unused walk-up code. */
  newCode(prefix: string): string {
    for (let i = 0; i < 50; i++) {
      const c = randomCode(prefix, 6);
      if (!this.getByCode(c) && !this.db.get('SELECT 1 FROM attendees WHERE code = ?', c)) return c;
    }
    throw new Error('could not allocate an attendee code');
  }

  /**
   * Insert or update by code. Only fields present in `input` are changed on update.
   * A soft-deleted attendee with the same code is revived.
   */
  upsert(input: AttendeeInput, source: string, opts: { reindex?: boolean } = {}): UpsertResult {
    const code = input.code;
    if (!code) throw new HttpError(400, 'code is required');
    const now = nowIso();
    const existing = this.db.get<DbRow>('SELECT * FROM attendees WHERE code = ?', code);
    if (!existing) {
      if (!(input.first || input.last)) throw new HttpError(400, 'first or last name is required');
      const id = newId();
      this.db.run(
        `INSERT INTO attendees(id, code, first, last, company, title, category, email, phone, extra, source, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        code,
        input.first ?? '',
        input.last ?? '',
        input.company || null,
        input.title || null,
        input.category || null,
        input.email || null,
        input.phone || null,
        input.extra && Object.keys(input.extra).length ? JSON.stringify(input.extra) : null,
        source,
        now,
        now,
      );
      const record = this.load(id);
      if (opts.reindex !== false) this.index.put(record);
      return { record, created: true, changed: true };
    }
    const sets: string[] = [];
    const vals: (string | null)[] = [];
    for (const f of FIELDS) {
      if (input[f] === undefined) continue;
      const nv = f === 'first' || f === 'last' ? input[f]! : input[f] || null;
      if ((existing[f] ?? (f === 'first' || f === 'last' ? '' : null)) !== nv) {
        sets.push(`${f} = ?`);
        vals.push(nv);
      }
    }
    if (input.extra !== undefined) {
      const nv = input.extra && Object.keys(input.extra).length ? JSON.stringify(input.extra) : null;
      if (nv !== existing.extra) {
        sets.push('extra = ?');
        vals.push(nv);
      }
    }
    const revived = existing.deleted_at !== null;
    if (revived) sets.push('deleted_at = NULL');
    if (sets.length === 0) return { record: fromRow(existing), created: false, changed: false };
    sets.push('updated_at = ?');
    vals.push(now);
    this.db.run(`UPDATE attendees SET ${sets.join(', ')} WHERE id = ?`, ...vals, existing.id);
    const record = this.load(existing.id);
    if (opts.reindex !== false) this.index.put(record);
    return { record, created: revived, changed: true };
  }

  /** Bulk upsert in one transaction; the index is rebuilt once at the end. */
  bulkUpsert(inputs: AttendeeInput[], source: string): { inserted: number; updated: number; unchanged: number; records: AttendeeRecord[] } {
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    const records: AttendeeRecord[] = [];
    this.db.tx(() => {
      for (const i of inputs) {
        const r = this.upsert(i, source, { reindex: false });
        if (r.created) inserted++;
        else if (r.changed) updated++;
        else unchanged++;
        records.push(r.record);
      }
    });
    if (inserted + updated > 0) this.reload();
    return { inserted, updated, unchanged, records };
  }

  /** Patch by id (code may be changed if unused). */
  update(id: string, patch: AttendeeInput): UpsertResult {
    const cur = this.get(id);
    if (!cur) throw new HttpError(404, 'attendee not found');
    if (patch.code && patch.code !== cur.code) {
      const other = this.db.get<{ id: string }>('SELECT id FROM attendees WHERE code = ?', patch.code);
      if (other && other.id !== id) throw new HttpError(409, `code ${patch.code} is already used`);
      this.db.run('UPDATE attendees SET code = ?, updated_at = ? WHERE id = ?', patch.code, nowIso(), id);
    }
    const res = this.upsert({ ...patch, code: patch.code ?? cur.code }, cur.source);
    if (patch.code && patch.code !== cur.code) {
      const record = this.load(id);
      this.index.put(record);
      return { record, created: false, changed: true };
    }
    return res;
  }

  /** Idempotent check-in. */
  checkIn(id: string): { record: AttendeeRecord; alreadyCheckedIn: boolean } {
    const cur = this.get(id);
    if (!cur) throw new HttpError(404, 'attendee not found');
    if (cur.checkedInAt) return { record: cur, alreadyCheckedIn: true };
    const now = nowIso();
    const r = this.db.run('UPDATE attendees SET checked_in_at = ?, updated_at = ? WHERE id = ? AND checked_in_at IS NULL', now, now, id);
    const record = this.load(id);
    this.index.put(record);
    return { record, alreadyCheckedIn: r.changes === 0 };
  }

  /** Undo a check-in (staff). */
  undoCheckIn(id: string): AttendeeRecord {
    if (!this.get(id)) throw new HttpError(404, 'attendee not found');
    this.db.run('UPDATE attendees SET checked_in_at = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
    const record = this.load(id);
    this.index.put(record);
    return record;
  }

  markPrinted(id: string): AttendeeRecord | undefined {
    if (!this.get(id)) return undefined;
    const now = nowIso();
    this.db.run('UPDATE attendees SET printed_count = printed_count + 1, last_printed_at = ? WHERE id = ?', now, id);
    const record = this.load(id);
    this.index.put(record);
    return record;
  }

  /** Soft delete (sync `deleted: true`). Returns true when something was deleted. */
  softDelete(code: string): boolean {
    const now = nowIso();
    const r = this.db.run('UPDATE attendees SET deleted_at = ?, updated_at = ? WHERE code = ? AND deleted_at IS NULL', now, now, code);
    const cur = this.getByCode(code);
    if (cur) this.index.remove(cur.id);
    return r.changes > 0;
  }

  stats(): { attendees: number; checkedIn: number; printed: number; walkups: number } {
    let checkedIn = 0;
    let printed = 0;
    let walkups = 0;
    for (const a of this.index.values()) {
      if (a.checkedInAt) checkedIn++;
      if (a.printedCount > 0) printed++;
      if (a.source === 'walkup') walkups++;
    }
    return { attendees: this.index.size, checkedIn, printed, walkups };
  }
}
