import { describe, expect, it } from 'vitest';
import { normalizeAttendee, normalizeJob, normalizePrinter, normalizeProfile, normalizeSettings, normalizeState, normalizeStats, listOf, normalizeDriverOptions, normalizeDiscovered } from '../src/lib/normalize.ts';

describe('normalize', () => {
  it('reads snake_case DB rows and camelCase JSON alike', () => {
    const a = normalizeAttendee({ id: 7, code: 'ORB-7', first: 'Anita', last: 'Rao', checked_in_at: '2026-12-16T09:00:00Z', printed_count: '2', extra: '{"diet":"veg"}' })!;
    expect(a).toMatchObject({ id: '7', code: 'ORB-7', checkedInAt: '2026-12-16T09:00:00Z', printedCount: 2, extra: { diet: 'veg' } });
    const b = normalizeAttendee({ id: 'x', code: 'C', firstName: 'A', lastName: 'B', checkedInAt: null, printedCount: 0 })!;
    expect(b).toMatchObject({ first: 'A', last: 'B', checkedInAt: null, printedCount: 0 });
    expect(normalizeAttendee({ first: 'no code' })).toBeNull();
  });

  it('unwraps list envelopes', () => {
    expect(listOf({ items: [1] })).toEqual([1]);
    expect(listOf({ attendees: [2] }, 'attendees')).toEqual([2]);
    expect(listOf([3])).toEqual([3]);
    expect(listOf(null)).toEqual([]);
  });

  it('jobs: maps state synonyms and {job} envelopes', () => {
    expect(normalizeJob({ job: { id: 5, state: 'completed' } })).toMatchObject({ id: '5', state: 'done' });
    expect(normalizeJob({ id: 6, state: 'error', error: 'jam' })).toMatchObject({ state: 'failed', error: 'jam' });
    expect(normalizeJob({ jobId: 'a', state: 'weird' })!.state).toBe('queued');
    expect(normalizeJob({})).toBeNull();
  });

  it('printers: state words, toner from markers, JSON columns', () => {
    const p = normalizePrinter({ id: 1, name: 'Pantum', backend: 'cups', last_state: 'processing', markers: '[{"level":42}]', formats: '["application/pdf"]', is_default: 1 })!;
    expect(p).toMatchObject({ id: '1', state: 'processing', isDefault: true, formats: ['application/pdf'] });
    expect(normalizePrinter({ id: 2, markers: [{ name: 'toner', level: 9 }], state: 'stopped' })).toMatchObject({ tonerPercent: 9, state: 'stopped' });
    expect(normalizePrinter({ queue: 'Q', status: { state: 'idle', tonerPercent: 50 } })).toMatchObject({ id: 'Q', tonerPercent: 50, state: 'idle', backend: 'ipp' });
  });

  it('media profiles from DB rows', () => {
    const p = normalizeProfile({ id: 3, name: 'Synthetic', page_size: 'Custom', custom_w_mm: 98, custom_h_mm: 138, offset_x_mm: '0.5', offset_y_mm: -1, scale_pct: 100, driver_options: '{"TonerSave":"Off"}', orientation: 'landscape' })!;
    expect(p).toMatchObject({ id: '3', pageSize: 'Custom', customWmm: 98, customHmm: 138, offsetXmm: 0.5, offsetYmm: -1, driverOptions: { TonerSave: 'Off' }, orientation: 'landscape', copies: 1 });
  });

  it('settings: defaults, clamps, snake keys', () => {
    const s = normalizeSettings({ event_name: 'X', idle_timeout_s: 3, reprint_policy: 'nope', print_path: 'dialog', walkup_categories: ['VIP'] });
    expect(s).toMatchObject({ eventName: 'X', idleTimeoutS: 10, reprintPolicy: 'pin', printPath: 'dialog', walkupCategories: ['VIP'] });
    expect(s.categories.length).toBeGreaterThan(0);
  });

  it('stats and state', () => {
    const st = normalizeStats({ total: 10, checked_in: 4, by_category: { VIP: { total: 2, checked_in: 1 }, Delegate: 8 }, last_errors: [{ at: 't', error: 'jam' }] });
    expect(st).toMatchObject({ total: 10, checkedIn: 4, byCategory: { VIP: { total: 2, checkedIn: 1 }, Delegate: { total: 8, checkedIn: 0 } }, recentErrors: [{ message: 'jam' }] });
    const state = normalizeState({ event: { name: 'Summit', date: 'Today' }, stats: { total: 1 }, printer: null });
    expect(state.settings.eventName).toBe('Summit');
    expect(state.printer).toBeNull();
  });

  it('driver options + discovery', () => {
    expect(normalizeDriverOptions({ options: [{ key: 'MediaType', label: 'Paper Type', choices: ['Plain', 'Thick'], default: 'Plain' }, { nokey: 1 }] })).toEqual([
      { key: 'MediaType', label: 'Paper Type', choices: ['Plain', 'Thick'], default: 'Plain' },
    ]);
    expect(normalizeDiscovered({ queue: 'Pantum_BP2310', uri: 'usb://Pantum/BP2310' })).toMatchObject({ backend: 'cups', source: 'cups', name: 'Pantum_BP2310' });
    expect(normalizeDiscovered({ uri: 'ipp://1.2.3.4/ipp/print', source: 'mdns' })).toMatchObject({ backend: 'ipp' });
  });
});
