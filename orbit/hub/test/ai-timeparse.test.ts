import { describe, expect, it } from 'vitest';
import { formatWhen, parseWhen } from '../src/ai/timeparse.ts';

// Wednesday 16 Dec 2026, 12:00 IST (06:30Z)
const NOW = new Date('2026-12-16T06:30:00Z');
const TZ = 'Asia/Kolkata';
const p = (s: string, now = NOW, tz = TZ) => parseWhen(s, now, tz);
const at = (s: string, now = NOW, tz = TZ) => p(s, now, tz)?.at.toISOString();

describe('parseWhen', () => {
  it('clock times later today', () => {
    expect(at('4pm')).toBe('2026-12-16T10:30:00.000Z');
    expect(at('at 4 pm')).toBe('2026-12-16T10:30:00.000Z');
    expect(at('at 16:30')).toBe('2026-12-16T11:00:00.000Z');
    expect(at('by 4:45pm')).toBe('2026-12-16T11:15:00.000Z');
    expect(at('at 4.30 p.m.')).toBe('2026-12-16T11:00:00.000Z');
  });

  it('rolls a past clock time to tomorrow', () => {
    expect(at('at 9am')).toBe('2026-12-17T03:30:00.000Z');
    expect(at('noon')).toBe('2026-12-17T06:30:00.000Z'); // exactly now → next noon
    expect(at('today at 9am')).toBe('2026-12-17T03:30:00.000Z');
  });

  it('bare "at N" for 1..7 means afternoon/evening', () => {
    expect(at('at 5')).toBe('2026-12-16T11:30:00.000Z');
    expect(at('at 10')).toBe('2026-12-17T04:30:00.000Z');
  });

  it('relative durations', () => {
    expect(at('in 20 minutes')).toBe('2026-12-16T06:50:00.000Z');
    expect(at('in 20 mins')).toBe('2026-12-16T06:50:00.000Z');
    expect(at('in 2 hours')).toBe('2026-12-16T08:30:00.000Z');
    expect(at('in an hour')).toBe('2026-12-16T07:30:00.000Z');
    expect(at('in half an hour')).toBe('2026-12-16T07:00:00.000Z');
    expect(at('in 3 days')).toBe('2026-12-19T06:30:00.000Z');
    expect(at('in a week')).toBe('2026-12-23T06:30:00.000Z');
  });

  it('tomorrow / tonight / day after tomorrow / parts of day', () => {
    expect(at('tomorrow 9am')).toBe('2026-12-17T03:30:00.000Z');
    expect(at('tomorrow at 9')).toBe('2026-12-17T03:30:00.000Z');
    expect(at('tomorrow')).toBe('2026-12-17T03:30:00.000Z');
    expect(at('tomorrow morning')).toBe('2026-12-17T03:30:00.000Z');
    expect(at('tomorrow evening')).toBe('2026-12-17T12:30:00.000Z');
    expect(at('tonight')).toBe('2026-12-16T14:30:00.000Z');
    expect(at('day after tomorrow at 6pm')).toBe('2026-12-18T12:30:00.000Z');
    expect(at('this evening')).toBe('2026-12-16T12:30:00.000Z');
  });

  it('weekdays', () => {
    expect(at('friday 3pm')).toBe('2026-12-18T09:30:00.000Z');
    expect(at('on Friday at 3:30pm')).toBe('2026-12-18T10:00:00.000Z');
    expect(at('wednesday 3pm')).toBe('2026-12-16T09:30:00.000Z'); // today, still ahead
    expect(at('wednesday 9am')).toBe('2026-12-23T03:30:00.000Z'); // today, already passed
    expect(at('next wednesday at 3pm')).toBe('2026-12-23T09:30:00.000Z');
    expect(at('monday')).toBe('2026-12-21T03:30:00.000Z');
    expect(at('next mon 10am')).toBe('2026-12-21T04:30:00.000Z');
  });

  it('month dates', () => {
    expect(at('on 20 dec at 6pm')).toBe('2026-12-20T12:30:00.000Z');
    expect(at('December 31st 11pm')).toBe('2026-12-31T17:30:00.000Z');
    expect(at('on 2 jan')).toBe('2027-01-02T03:30:00.000Z');
    expect(at('on 1 dec')).toBe('2027-12-01T03:30:00.000Z'); // already past this year
  });

  it('recurrence', () => {
    const r = p('every weekday at 9am standup')!;
    expect(r.repeat).toBe('weekdays');
    expect(r.at.toISOString()).toBe('2026-12-17T03:30:00.000Z');
    expect(r.rest).toBe('standup');
    expect(p('daily at 8pm')!.repeat).toBe('daily');
    const w = p('every monday at 10')!;
    expect(w.repeat).toBe('weekly');
    expect(w.at.toISOString()).toBe('2026-12-21T04:30:00.000Z');
    expect(p('monthly')!.repeat).toBe('monthly');
    // weekdays rolls Saturday → Monday
    const sat = new Date('2026-12-19T06:30:00Z');
    expect(at('every weekday at 9am', sat)).toBe('2026-12-21T03:30:00.000Z');
  });

  it('returns the remaining text without time phrases', () => {
    expect(p('call the florist at 4pm')!.rest).toBe('call the florist');
    expect(p('in 20 minutes to check on the DJ')!.rest).toBe('check on the DJ');
    expect(p('tomorrow 9am send invoices to Zentrix')!.rest).toBe('send invoices to Zentrix');
    expect(p('confirm 200 marigold strings by 6pm today')!.rest).toBe('confirm 200 marigold strings');
  });

  it('returns null when there is no time', () => {
    expect(p('call the florist')).toBeNull();
    expect(p('book 20 chairs for 200 guests')).toBeNull();
    expect(p('in a meeting')).toBeNull();
    expect(p('sat down with the client')).toBeNull();
  });

  it('does not treat quantities as times', () => {
    expect(p('order 30 chairs at 5pm')!.rest).toBe('order 30 chairs');
  });

  it('respects DST in other timezones', () => {
    // US DST starts 2026-03-08. "tomorrow 9am" from Saturday evening → 9:00 EDT = 13:00Z.
    const ny = new Date('2026-03-07T23:00:00Z');
    expect(at('tomorrow 9am', ny, 'America/New_York')).toBe('2026-03-08T13:00:00.000Z');
  });
});

describe('formatWhen', () => {
  it('renders relative day names in the timezone', () => {
    expect(formatWhen(new Date('2026-12-16T10:30:00Z'), NOW, TZ)).toBe('today 4:00 pm');
    expect(formatWhen(new Date('2026-12-17T03:30:00Z'), NOW, TZ)).toBe('tomorrow 9:00 am');
    expect(formatWhen(new Date('2026-12-18T09:30:00Z'), NOW, TZ)).toBe('Fri 18 Dec, 3:00 pm');
  });
});
