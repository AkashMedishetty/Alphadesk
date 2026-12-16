import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { AttendeeIndex, type AttendeeRecord, Attendees, cleanInput, normText } from '../src/attendees.ts';
import { Db } from '../src/db.ts';
import { tempDir } from './helpers.ts';

function rec(i: number, o: Partial<AttendeeRecord> = {}): AttendeeRecord {
  return {
    id: `id${i}`,
    code: `C${i}`,
    first: 'First',
    last: 'Last',
    checkedInAt: null,
    printedCount: 0,
    lastPrintedAt: null,
    source: 'csv',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...o,
  };
}

describe('search index', () => {
  const idx = new AttendeeIndex();
  idx.rebuild([
    rec(1, { code: 'REG-001', first: 'Priya', last: 'Raghunathan', company: 'Northwind Traders', category: 'Speaker', email: 'priya@example.com' }),
    rec(2, { code: 'REG-002', first: 'José', last: 'Álvarez', company: 'Contoso', category: 'Delegate' }),
    rec(3, { code: 'REG-003', first: 'Anita', last: 'Rao', company: 'Fabrikam', category: 'VIP', checkedInAt: '2026-01-01T10:00:00Z' }),
    rec(4, { code: 'REG-004', first: 'Rahul', last: 'Mehta', company: 'Northwind Traders', category: 'Delegate' }),
    rec(5, { code: 'PRI-9', first: 'Zed', last: 'Prior', company: 'Acme' }),
  ]);

  it('prefix-matches every token across first/last/company', () => {
    expect(idx.search({ q: 'pri rag' }).items.map((a) => a.code)).toEqual(['REG-001']);
    expect(idx.search({ q: 'north' }).items.map((a) => a.code).sort()).toEqual(['REG-001', 'REG-004']);
    expect(idx.search({ q: 'ra' }).items.map((a) => a.code)).toEqual(expect.arrayContaining(['REG-001', 'REG-003', 'REG-004']));
  });

  it('ignores accents and case', () => {
    expect(idx.search({ q: 'jose alv' }).items[0]!.code).toBe('REG-002');
    expect(idx.search({ q: 'ÁLVAREZ' }).items[0]!.code).toBe('REG-002');
    expect(normText('  Ångström-Ñandú ')).toBe('angstrom nandu');
  });

  it('ranks an exact code (scanned QR) first and finds by code', () => {
    expect(idx.search({ q: 'reg-003' }).items[0]!.code).toBe('REG-003');
    expect(idx.search({ q: 'REG-00' }).total).toBe(4);
    expect(idx.getByCode('reg-004')!.first).toBe('Rahul');
  });

  it('ranks first-name matches above surname matches', () => {
    const r = idx.search({ q: 'pri' }).items.map((a) => a.code);
    expect(r[0]).toBe('REG-001'); // Priya (first name) before Prior (surname) and PRI-9 code
    expect(r).toContain('PRI-9');
  });

  it('filters by category and check-in state; empty query lists alphabetically', () => {
    expect(idx.search({ category: 'delegate' }).items.map((a) => a.code).sort()).toEqual(['REG-002', 'REG-004']);
    expect(idx.search({ checkedIn: true }).items.map((a) => a.code)).toEqual(['REG-003']);
    expect(idx.search({ limit: 2 }).items.length).toBe(2);
    expect(idx.search({}).total).toBe(5);
    expect(idx.search({ q: 'nobody here' }).total).toBe(0);
    expect(idx.categories()[0]).toEqual({ category: 'Delegate', count: 2 });
  });

  it('searches 20 000 attendees in well under 50 ms', () => {
    const big = new AttendeeIndex();
    const firsts = ['Priya', 'Rahul', 'Anita', 'John', 'Mei', 'Carlos', 'Fatima', 'Olu', 'Sven', 'Aiko'];
    const lasts = ['Sharma', 'Smith', 'Rao', 'Garcia', 'Chen', 'Okafor', 'Nilsson', 'Tanaka', 'Mehta', 'Khan'];
    const cos = ['Northwind', 'Contoso', 'Fabrikam', 'Adatum', 'Litware', 'Tailspin', 'Wingtip'];
    const list: AttendeeRecord[] = [];
    for (let i = 0; i < 20_000; i++) list.push(rec(i, { code: `A${String(i).padStart(5, '0')}`, first: firsts[i % 10]!, last: lasts[(i * 7) % 10]! + (i % 97), company: cos[i % 7] }));
    const t0 = performance.now();
    big.rebuild(list);
    const buildMs = performance.now() - t0;
    big.search({ q: 'x' }); // warm the sorted cache
    const queries = ['p', 'pr', 'pri', 'priya', 'priya sh', 'north', 'a12345', 'mei chen', 'zzz', 'r'];
    let worst = 0;
    for (const q of queries) {
      const s = performance.now();
      big.search({ q, limit: 20 });
      worst = Math.max(worst, performance.now() - s);
    }
    expect(big.search({ q: 'A12345' }).items[0]!.code).toBe('A12345');
    expect(worst).toBeLessThan(50);
    expect(buildMs).toBeLessThan(2000);
  });
});

describe('Attendees repository', () => {
  let td: ReturnType<typeof tempDir>;
  let db: Db;
  let repo: Attendees;
  beforeEach(() => {
    td = tempDir();
    db = new Db(join(td.dir, 'a.db'));
    repo = new Attendees(db);
  });
  afterEach(() => {
    db.close();
    td.cleanup();
  });

  it('upserts by code, only touching provided fields', () => {
    const a = repo.upsert({ code: 'X1', first: 'Ann', last: 'Lee', company: 'Adatum' }, 'csv');
    expect(a.created).toBe(true);
    const b = repo.upsert({ code: 'X1', title: 'CEO' }, 'api');
    expect(b).toMatchObject({ created: false, changed: true });
    expect(b.record).toMatchObject({ first: 'Ann', company: 'Adatum', title: 'CEO', source: 'csv' });
    expect(repo.upsert({ code: 'X1', title: 'CEO' }, 'api').changed).toBe(false);
    expect(repo.index.search({ q: 'ceo' }).total).toBe(0); // title is not a search field
    expect(repo.index.search({ q: 'adatum' }).total).toBe(1);
  });

  it('check-in is idempotent', () => {
    const { record } = repo.upsert({ code: 'X2', first: 'Bo' }, 'csv');
    const first = repo.checkIn(record.id);
    const second = repo.checkIn(record.id);
    expect(first.alreadyCheckedIn).toBe(false);
    expect(second.alreadyCheckedIn).toBe(true);
    expect(second.record.checkedInAt).toBe(first.record.checkedInAt);
    expect(repo.stats().checkedIn).toBe(1);
  });

  it('bulk upserts, soft-deletes and revives', () => {
    const r = repo.bulkUpsert(
      [
        { code: 'B1', first: 'One' },
        { code: 'B2', first: 'Two' },
      ],
      'csv',
    );
    expect(r).toMatchObject({ inserted: 2, updated: 0 });
    expect(repo.softDelete('B1')).toBe(true);
    expect(repo.getByCode('B1')).toBeUndefined();
    expect(repo.stats().attendees).toBe(1);
    const back = repo.upsert({ code: 'B1', first: 'One' }, 'sync');
    expect(back.created).toBe(true);
    expect(repo.getByCode('B1')).toBeDefined();
    // survives a reload from the DB
    const again = new Attendees(db);
    expect(again.stats().attendees).toBe(2);
  });

  it('changes a code via update and keeps the index consistent', () => {
    const { record } = repo.upsert({ code: 'OLD', first: 'Cy' }, 'csv');
    repo.update(record.id, { code: 'NEW' });
    expect(repo.getByCode('OLD')).toBeUndefined();
    expect(repo.getByCode('NEW')!.id).toBe(record.id);
    repo.upsert({ code: 'TAKEN', first: 'Di' }, 'csv');
    expect(() => repo.update(record.id, { code: 'TAKEN' })).toThrow(/already used/);
  });

  it('validates input', () => {
    expect(() => cleanInput({ code: 'bad code with spaces' })).toThrow(/invalid attendee code/);
    expect(() => cleanInput({ email: 'nope' })).toThrow(/email/);
    expect(cleanInput({ first: '  Ann  ', extra: { shirt: 'M', n: 3 } })).toEqual({ first: 'Ann', extra: { shirt: 'M', n: 3 } });
    expect(() => repo.upsert({ code: 'N1' }, 'csv')).toThrow(/name is required/);
  });
});
