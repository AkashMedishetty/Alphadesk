import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Scheduler, isMarketHours } from '../../utils/scheduler.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('isMarketHours', () => {
  it('returns true during market hours on a weekday (IST)', () => {
    // Wednesday 2025-01-15 at 10:00 AM IST = 04:30 UTC
    const date = new Date('2025-01-15T04:30:00Z');
    expect(isMarketHours(date)).toBe(true);
  });

  it('returns false before market open on a weekday', () => {
    // Wednesday 2025-01-15 at 9:00 AM IST = 03:30 UTC
    const date = new Date('2025-01-15T03:30:00Z');
    expect(isMarketHours(date)).toBe(false);
  });

  it('returns false after market close on a weekday', () => {
    // Wednesday 2025-01-15 at 4:00 PM IST = 10:30 UTC
    const date = new Date('2025-01-15T10:30:00Z');
    expect(isMarketHours(date)).toBe(false);
  });

  it('returns true at exactly market open (9:15 AM IST)', () => {
    // 9:15 AM IST = 03:45 UTC
    const date = new Date('2025-01-15T03:45:00Z');
    expect(isMarketHours(date)).toBe(true);
  });

  it('returns true at exactly market close (3:30 PM IST)', () => {
    // 3:30 PM IST = 10:00 UTC
    const date = new Date('2025-01-15T10:00:00Z');
    expect(isMarketHours(date)).toBe(true);
  });

  it('returns false on Saturday', () => {
    // Saturday 2025-01-18 at 10:00 AM IST = 04:30 UTC
    const date = new Date('2025-01-18T04:30:00Z');
    expect(isMarketHours(date)).toBe(false);
  });

  it('returns false on Sunday', () => {
    // Sunday 2025-01-19 at 10:00 AM IST = 04:30 UTC
    const date = new Date('2025-01-19T04:30:00Z');
    expect(isMarketHours(date)).toBe(false);
  });
});

describe('Scheduler', () => {
  let scheduler;

  beforeEach(() => {
    vi.useFakeTimers();
    scheduler = new Scheduler();
  });

  afterEach(() => {
    scheduler.stop();
    vi.useRealTimers();
  });

  it('registers and starts tasks', () => {
    const fn = vi.fn();
    scheduler.register('test-task', fn, 1000);
    scheduler.start();

    expect(scheduler.isRunning()).toBe(true);
    expect(scheduler.getTaskNames()).toEqual(['test-task']);
  });

  it('executes tasks at the specified interval', () => {
    const fn = vi.fn();
    scheduler.register('tick', fn, 500);
    scheduler.start();

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('stops all tasks when stop() is called', () => {
    const fn = vi.fn();
    scheduler.register('tick', fn, 500);
    scheduler.start();

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);

    scheduler.stop();
    expect(scheduler.isRunning()).toBe(false);

    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1); // no more calls
  });

  it('replaces a task if registered with the same name', () => {
    const fn1 = vi.fn();
    const fn2 = vi.fn();

    scheduler.register('dup', fn1, 500);
    scheduler.register('dup', fn2, 500);
    scheduler.start();

    vi.advanceTimersByTime(500);
    expect(fn1).not.toHaveBeenCalled();
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('auto-starts a task registered after start()', () => {
    scheduler.start();
    const fn = vi.fn();
    scheduler.register('late', fn, 300);

    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not execute market-hours-only tasks outside market hours', () => {
    // Set time to Saturday 10:00 AM IST (outside market hours)
    vi.setSystemTime(new Date('2025-01-18T04:30:00Z'));

    const fn = vi.fn();
    scheduler.register('market-only', fn, 500, { runDuringMarketHoursOnly: true });
    scheduler.start();

    vi.advanceTimersByTime(1500);
    expect(fn).not.toHaveBeenCalled();
  });

  it('executes market-hours-only tasks during market hours', () => {
    // Set time to Wednesday 10:00 AM IST (during market hours)
    vi.setSystemTime(new Date('2025-01-15T04:30:00Z'));

    const fn = vi.fn();
    scheduler.register('market-only', fn, 500, { runDuringMarketHoursOnly: true });
    scheduler.start();

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('handles task errors gracefully without stopping the scheduler', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('boom'));
    scheduler.register('failing', fn, 500);
    scheduler.start();

    // Advance to trigger the interval, then flush the async tick
    await vi.advanceTimersByTimeAsync(500);

    // Scheduler should still be running despite the error
    expect(scheduler.isRunning()).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('start() is idempotent', () => {
    const fn = vi.fn();
    scheduler.register('once', fn, 500);
    scheduler.start();
    scheduler.start(); // second call should be no-op

    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1); // not doubled
  });

  it('stop() is idempotent', () => {
    scheduler.start();
    scheduler.stop();
    scheduler.stop(); // should not throw
    expect(scheduler.isRunning()).toBe(false);
  });
});
