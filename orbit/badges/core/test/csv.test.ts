import { describe, expect, it } from 'vitest';
import { detectDelimiter, guessMapping, importAttendeesCsv, mapRows, parseCsv, splitFullName } from '../src/csv.ts';

describe('parseCsv (RFC 4180)', () => {
  it('handles quotes, escaped quotes, embedded delimiters and newlines', () => {
    const r = parseCsv('a,b,c\r\n"x, y","He said ""hi""","multi\r\nline"\r\n');
    expect(r.rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'He said "hi"', 'multi\r\nline'],
    ]);
    expect(r.warnings).toEqual([]);
  });
  it('strips a BOM, accepts LF, CR and missing trailing newline', () => {
    expect(parseCsv('﻿name\nAna').rows).toEqual([['name'], ['Ana']]);
    expect(parseCsv('a\rb\rc').rows).toEqual([['a'], ['b'], ['c']]);
  });
  it('autodetects ; and tab delimiters (Excel EU exports)', () => {
    expect(detectDelimiter('First;Last;Company\nA;B;C')).toBe(';');
    expect(detectDelimiter('"a,b";c;d')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(parseCsv('First;Last\n"Müller; Jr";Ana').rows).toEqual([['First', 'Last'], ['Müller; Jr', 'Ana']]);
  });
  it('keeps empty fields, skips blank rows, trims unquoted cells only', () => {
    const r = parseCsv('a,b,c\n1,,3\n\n , , \n" x ",y ,z');
    expect(r.rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
      [' x ', 'y', 'z'],
    ]);
    expect(parseCsv('a,b\n,', { skipEmptyRows: false }).rows).toEqual([['a', 'b'], ['', '']]);
  });
  it('reports ragged rows and unterminated quotes but still parses', () => {
    const r = parseCsv('a,b\n1,2,3\n"open,4');
    expect(r.rows[1]).toEqual(['1', '2', '3']);
    expect(r.rows[2]).toEqual(['open,4']);
    expect(r.warnings.join()).toMatch(/unterminated/);
    expect(r.warnings.join()).toMatch(/different number of columns/);
  });
  it('tolerates stray quotes in unquoted fields', () => {
    expect(parseCsv('5" screen,x').rows).toEqual([['5" screen', 'x']]);
  });
});

describe('column mapping', () => {
  it('guesses common header spellings', () => {
    expect(guessMapping(['First Name', 'Last Name', 'Organisation', 'Designation', 'Ticket Type', 'Email Address', 'Mobile No', 'Registration No'])).toEqual({
      first: 0, last: 1, company: 2, title: 3, category: 4, email: 5, phone: 6, code: 7,
    });
    expect(guessMapping(['firstname', 'surname', 'Company Name', 'Job Title', 'Category', 'E-mail', 'Phone', 'ID'])).toEqual({
      first: 0, last: 1, company: 2, title: 3, category: 4, email: 5, phone: 6, code: 7,
    });
    expect(guessMapping(['Name', 'Company', 'Attendee Type', 'Order ID'])).toEqual({ fullName: 0, company: 1, category: 2, code: 3 });
    expect(guessMapping(['Badge Name', 'Role', 'Pass', 'Code'])).toEqual({ fullName: 0, title: 1, category: 2, code: 3 });
  });
  it('splits full names, dropping honorifics', () => {
    expect(splitFullName('Dr. Anita Rao')).toEqual({ first: 'Anita', last: 'Rao' });
    expect(splitFullName('Mary Ann  Smith')).toEqual({ first: 'Mary Ann', last: 'Smith' });
    expect(splitFullName('Rao, Anita')).toEqual({ first: 'Anita', last: 'Rao' });
    expect(splitFullName('Cher')).toEqual({ first: 'Cher', last: '' });
    expect(splitFullName('  ')).toEqual({ first: '', last: '' });
  });
  it('imports attendees with generated codes, extra columns, duplicates and skips', () => {
    const csv = [
      'Name;Company;Ticket Type;Order ID;Dietary',
      'Dr. Anita Rao;Acme;VIP;A-1;Veg',
      'Kwame Mensah;Globex;Delegate;;',
      ';NoName Ltd;Delegate;A-3;',
      'Dup Person;X;Delegate;A-1;',
    ].join('\r\n');
    const r = importAttendeesCsv(csv);
    expect(r.delimiter).toBe(';');
    expect(r.mapping).toEqual({ fullName: 0, company: 1, category: 2, code: 3 });
    expect(r.attendees).toEqual([
      { code: 'A-1', first: 'Anita', last: 'Rao', company: 'Acme', category: 'VIP', extra: { Dietary: 'Veg' } },
      { code: 'A00002', first: 'Kwame', last: 'Mensah', company: 'Globex', category: 'Delegate' },
    ]);
    expect(r.skipped).toEqual([
      { row: 4, reason: 'no name' },
      { row: 5, reason: 'duplicate code A-1' },
    ]);
    expect(r.duplicates).toEqual(['A-1']);
  });
  it('mapRows with an explicit mapping and no header', () => {
    const r = mapRows([['Z1', 'Li', 'Wei']], { code: 0, first: 2, last: 1 }, { hasHeader: false, keepExtra: false });
    expect(r.attendees).toEqual([{ code: 'Z1', first: 'Wei', last: 'Li' }]);
  });
});
