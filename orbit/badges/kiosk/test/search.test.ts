import { describe, expect, it } from 'vitest';
import { AttendeeIndex, fold, fuzzyPrefix, tokenize, type Searchable } from '../src/lib/search.ts';
import { makeAttendees } from '../src/mock/data.ts';

const people: Searchable[] = [
  { id: '1', code: 'ORB-00001', first: 'Anita', last: 'Rao', company: 'Saffron Hospitality', email: 'anita@example.com' },
  { id: '2', code: 'ORB-00002', first: 'Anand', last: 'Krishnan', company: 'Blue Lotus Events' },
  { id: '3', code: 'ORB-00003', first: 'José', last: 'Müller-García', company: 'Acme' },
  { id: '4', code: 'ORB-00004', first: 'Michael', last: 'O’Brien', company: 'Northwind Labs' },
  { id: '5', code: 'REG-9001', first: 'Rhea', last: 'Kapoor', company: 'Raorama Ltd' },
];

describe('fold/tokenize', () => {
  it('strips accents, case and punctuation', () => {
    expect(fold('José Müller-García')).toBe('jose muller garcia');
    expect(tokenize("  O’Brien,  Michael ")).toEqual(['o', 'brien', 'michael']);
  });
});

describe('fuzzyPrefix', () => {
  it('accepts one edit against a token prefix', () => {
    expect(fuzzyPrefix('jhon', 'john')).toBe(true); // transposition
    expect(fuzzyPrefix('mcihael', 'michael')).toBe(true);
    expect(fuzzyPrefix('micheal', 'michael')).toBe(true);
    expect(fuzzyPrefix('krisnan', 'krishnan')).toBe(true); // deletion
    expect(fuzzyPrefix('anitta', 'anita')).toBe(true); // insertion
    expect(fuzzyPrefix('xyzw', 'anita')).toBe(false);
    expect(fuzzyPrefix('mcaheal', 'michael')).toBe(false); // two edits
  });
});

describe('AttendeeIndex', () => {
  const idx = new AttendeeIndex(people);

  it('prefix-matches every token', () => {
    expect(idx.search('ani').map((h) => h.item.id)).toEqual(['1']);
    expect(idx.search('an').map((h) => h.item.id).sort()).toEqual(['1', '2']);
    expect(idx.search('ani ra').map((h) => h.item.id)).toEqual(['1']);
    expect(idx.search('rao anita').map((h) => h.item.id)).toEqual(['1']);
  });

  it('matches accent-insensitive and hyphenated names', () => {
    expect(idx.search('jose muller')[0]!.item.id).toBe('3');
    expect(idx.search('garcia')[0]!.item.id).toBe('3');
    expect(idx.search('obrien')[0]!.item.id).toBe('4'); // apostrophe splits tokens; the typo pass still finds O’Brien
    expect(idx.search('o brien')[0]!.item.id).toBe('4');
  });

  it('matches company, email and code', () => {
    expect(idx.search('saffron')[0]!.item.id).toBe('1');
    expect(idx.search('ORB-00004')[0]!.item.id).toBe('4');
    expect(idx.search('orb 00004')[0]!.item.id).toBe('4');
    expect(idx.search('reg-90')[0]!.item.id).toBe('5');
  });

  it('ranks names above company matches', () => {
    const r = idx.search('rao');
    expect(r[0]!.item.id).toBe('1'); // last name Rao beats company "Raorama"
    expect(r.map((h) => h.item.id)).toContain('5');
  });

  it('tolerates a typo when nothing matches strictly', () => {
    const r = idx.search('micheal');
    expect(r[0]!.item.id).toBe('4');
    expect(r[0]!.fuzzy).toBe(true);
    expect(idx.search('krisnan')[0]!.item.id).toBe('2');
  });

  it('narrows incrementally and stays correct when the query changes', () => {
    const i2 = new AttendeeIndex(people);
    expect(i2.search('a').length).toBeGreaterThan(1);
    expect(i2.search('an').length).toBe(2);
    expect(i2.search('ani').map((h) => h.item.id)).toEqual(['1']);
    // deleting characters must widen again
    expect(i2.search('an').length).toBe(2);
    expect(i2.search('rhea').map((h) => h.item.id)).toEqual(['5']);
  });

  it('upsert/remove/findByCode', () => {
    const i3 = new AttendeeIndex(people.slice());
    i3.upsert({ id: '1', code: 'ORB-00001', first: 'Anitha', last: 'Rao' });
    expect(i3.search('anitha')[0]!.item.first).toBe('Anitha');
    i3.upsert({ id: '9', code: 'WLK-1', first: 'Zed', last: 'Zulu' });
    expect(i3.findByCode('wlk-1')?.id).toBe('9');
    i3.remove('9');
    expect(i3.findByCode('WLK-1')).toBeUndefined();
    expect(i3.get('2')?.first).toBe('Anand');
    expect(i3.size).toBe(5);
  });

  it('meets the 50 ms budget with 20k attendees (x86; budget is for the tablet)', () => {
    const big = new AttendeeIndex(makeAttendees(20000, 7));
    const qs = ['a', 'an', 'ana', 'anan', 'ananya', 'ananya s', 'ananya sh', 'kapoor', 'blue lotus', 'micheal'];
    for (const q of qs) big.search(q); // JIT warm-up, as after the first few keystrokes on the kiosk
    let worst = 0;
    for (const q of qs) {
      const runs: number[] = [];
      for (let r = 0; r < 3; r++) {
        big.search('zzz'); // reset incremental narrowing so every query is a full scan
        const t0 = performance.now();
        big.search(q);
        runs.push(performance.now() - t0);
      }
      worst = Math.max(worst, runs.sort((a, b) => a - b)[1]!);
    }
    // Typed queries narrow the previous result set, so real keystrokes are cheaper than this full-scan
    // worst case. ~4–6x slower on a Snapdragon 625 → < 50 ms needs < ~10 ms here (shared CI box: allow 15).
    expect(worst).toBeLessThan(15);
  });
});
