import { describe, expect, it } from 'vitest';
import { ReconnectingEventSource, backoffDelay, type EventSourceLike } from '../src/lib/sse.ts';
import { decodeStationEvent } from '../src/lib/station.ts';

class FakeES implements EventSourceLike {
  onopen: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  listeners = new Map<string, (ev: { data: string }) => void>();
  closed = false;
  constructor(readonly url: string) {}
  addEventListener(t: string, f: (ev: { data: string }) => void) {
    this.listeners.set(t, f);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown) {
    const f = type === 'message' ? this.onmessage : this.listeners.get(type);
    f?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
}

function harness() {
  const made: FakeES[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let now = 0;
  const msgs: Array<[string, unknown]> = [];
  const status: boolean[] = [];
  const es = new ReconnectingEventSource('/api/events', {
    create: (u) => {
      const e = new FakeES(u);
      made.push(e);
      return e;
    },
    onMessage: (t, d) => msgs.push([t, d]),
    onStatus: (c) => status.push(c),
    random: () => 0.5,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => undefined,
    now: () => now,
  });
  return { es, made, timers, msgs, status, tick: (ms: number) => (now += ms) };
}

describe('ReconnectingEventSource', () => {
  it('backoffDelay grows exponentially, is capped and jittered', () => {
    expect(backoffDelay(0, 1000, 15000, 0.5)).toBe(1000);
    expect(backoffDelay(1, 1000, 15000, 0.5)).toBe(2000);
    expect(backoffDelay(3, 1000, 15000, 0.5)).toBe(8000);
    expect(backoffDelay(10, 1000, 15000, 0.5)).toBe(15000);
    expect(backoffDelay(2, 1000, 15000, 1)).toBe(5000);
    expect(backoffDelay(2, 1000, 15000, 0)).toBe(3000);
  });

  it('delivers named and default events as parsed JSON', () => {
    const h = harness();
    h.made[0]!.onopen?.({});
    h.made[0]!.emit('job', { job: { id: 1, state: 'printing' } });
    h.made[0]!.emit('message', { type: 'stats', stats: { total: 3 } });
    h.made[0]!.emit('printer', 'not json');
    expect(h.msgs).toEqual([
      ['job', { job: { id: 1, state: 'printing' } }],
      ['message', { type: 'stats', stats: { total: 3 } }],
      ['printer', 'not json'],
    ]);
    expect(h.status).toEqual([true]);
  });

  it('reconnects with backoff after errors and resets after a healthy period', () => {
    const h = harness();
    h.made[0]!.onopen?.({});
    h.made[0]!.onerror?.({});
    expect(h.made[0]!.closed).toBe(true);
    expect(h.status).toEqual([true, false]);
    expect(h.timers.map((t) => t.ms)).toEqual([1000]);
    h.timers[0]!.fn();
    expect(h.made).toHaveLength(2);
    h.made[1]!.onerror?.({}); // fails before opening
    expect(h.timers.map((t) => t.ms)).toEqual([1000, 2000]);
    h.timers[1]!.fn();
    h.made[2]!.onopen?.({});
    h.tick(31000);
    h.made[2]!.onerror?.({});
    expect(h.timers.at(-1)!.ms).toBe(1000); // reset after > 30 s healthy
  });

  it('close() stops reconnecting; kick() reconnects immediately', () => {
    const h = harness();
    h.made[0]!.onerror?.({});
    h.es.kick();
    expect(h.made).toHaveLength(2);
    h.es.close();
    expect(h.made[1]!.closed).toBe(true);
    h.made[1]!.onerror?.({});
    expect(h.made).toHaveLength(2);
  });
});

describe('decodeStationEvent', () => {
  it('maps SSE events to typed station events', () => {
    expect(decodeStationEvent('job', { job: { id: 3, state: 'done' } })).toMatchObject({ type: 'job', job: { id: '3', state: 'done' } });
    expect(decodeStationEvent('message', { type: 'printer', printer: { id: 'p', state: 'idle' } })).toMatchObject({ type: 'printer' });
    expect(decodeStationEvent('checkin', { attendee: { id: 1, code: 'A' } })).toMatchObject({ type: 'attendee', attendee: { id: '1' } });
    expect(decodeStationEvent('stats', { total: 4 })).toMatchObject({ type: 'stats', stats: { total: 4 } });
    expect(decodeStationEvent('nonsense', {})).toBeNull();
  });
});
