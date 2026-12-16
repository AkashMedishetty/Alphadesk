import { describe, expect, it } from 'vitest';
import { BatchRunner, type BatchProgress } from '../src/lib/batch.ts';

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), label: `P${i}` }));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('BatchRunner', () => {
  it('sends everything in order and reports progress', async () => {
    const sent: string[] = [];
    const seen: BatchProgress[] = [];
    const r = new BatchRunner(items(5), { send: async (it) => void sent.push(it.id), onProgress: (p) => seen.push(p) });
    const p = await r.start();
    expect(sent).toEqual(['0', '1', '2', '3', '4']);
    expect(p).toMatchObject({ status: 'done', sent: 5, failed: 0, total: 5 });
    expect(seen.at(-1)!.status).toBe('done');
  });

  it('pauses, resumes and cancels', async () => {
    const sent: string[] = [];
    let release: (() => void) | null = null;
    const r = new BatchRunner(items(6), {
      send: (it) =>
        new Promise<void>((res) => {
          sent.push(it.id);
          release = res;
        }),
    });
    const done = r.start();
    await tick();
    expect(sent).toEqual(['0']);
    r.pause();
    release!();
    await tick();
    await tick();
    expect(sent).toEqual(['0']); // paused: nothing new started
    expect(r.progress.status).toBe('paused');
    r.resume();
    await tick();
    expect(sent).toEqual(['0', '1']);
    r.cancel();
    release!();
    const p = await done;
    expect(p.status).toBe('canceled');
    expect(p.sent).toBe(2);
  });

  it('retries transient failures and records permanent ones', async () => {
    let calls = 0;
    const r = new BatchRunner(items(3), {
      send: async (it) => {
        calls++;
        if (it.id === '0' && calls === 1) throw Object.assign(new Error('offline'), { transient: true });
        if (it.id === '1') throw new Error('Attendee not found');
      },
      isTransient: (e) => (e as { transient?: boolean }).transient === true,
      retries: 2,
      delay: async () => undefined,
    });
    const p = await r.start();
    expect(p).toMatchObject({ sent: 2, failed: 1 });
    expect(p.errors).toEqual([{ id: '1', label: 'P1', error: 'Attendee not found' }]);
  });

  it('runs with concurrency and handles an empty list', async () => {
    let inFlight = 0;
    let max = 0;
    const r = new BatchRunner(items(10), {
      concurrency: 3,
      send: async () => {
        inFlight++;
        max = Math.max(max, inFlight);
        await tick();
        inFlight--;
      },
    });
    expect((await r.start()).sent).toBe(10);
    expect(max).toBe(3);
    expect((await new BatchRunner([], { send: async () => undefined }).start()).status).toBe('done');
  });
});
