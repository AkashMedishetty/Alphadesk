// Interval-based task scheduler with market-hours-only execution support
// Validates: Requirements 17.4

import logger from './logger.js';

/**
 * Check whether the current moment falls within Indian market hours.
 * Market hours: 9:15 AM – 3:30 PM IST on weekdays (Mon–Fri).
 * IST is UTC+5:30.
 *
 * @param {Date} [now] - optional date for testability
 * @returns {boolean}
 */
function isMarketHours(now = new Date()) {
  // Convert to IST
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const istMs = utcMs + 5.5 * 60 * 60_000;
  const ist = new Date(istMs);

  const day = ist.getDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return false;

  const hours = ist.getHours();
  const minutes = ist.getMinutes();
  const totalMinutes = hours * 60 + minutes;

  const marketOpen = 9 * 60 + 15;   // 9:15 AM IST = 555 min
  const marketClose = 15 * 60 + 30;  // 3:30 PM IST = 930 min

  return totalMinutes >= marketOpen && totalMinutes <= marketClose;
}

class Scheduler {
  constructor() {
    /** @type {Map<string, { fn: Function, intervalMs: number, options: Object, timerId: NodeJS.Timeout|null }>} */
    this._tasks = new Map();
    this._running = false;
  }

  /**
   * Register a periodic task.
   *
   * @param {string} name - Unique task identifier
   * @param {Function} fn - Async function to execute on each tick
   * @param {number} intervalMs - Interval in milliseconds between executions
   * @param {Object} [options]
   * @param {boolean} [options.runDuringMarketHoursOnly=false] - Skip execution outside market hours
   */
  register(name, fn, intervalMs, options = {}) {
    if (this._tasks.has(name)) {
      logger.warn({ message: `Scheduler: task "${name}" already registered, replacing` });
      this._clearTask(name);
    }

    this._tasks.set(name, {
      fn,
      intervalMs,
      options: { runDuringMarketHoursOnly: false, ...options },
      timerId: null,
    });

    // If the scheduler is already running, start this task immediately
    if (this._running) {
      this._startTask(name);
    }
  }

  /**
   * Start all registered tasks.
   */
  start() {
    if (this._running) return;
    this._running = true;

    for (const name of this._tasks.keys()) {
      this._startTask(name);
    }

    logger.info({ message: `Scheduler started with ${this._tasks.size} task(s)` });
  }

  /**
   * Stop all running tasks and clear timers.
   */
  stop() {
    if (!this._running) return;
    this._running = false;

    for (const name of this._tasks.keys()) {
      this._clearTask(name);
    }

    logger.info({ message: 'Scheduler stopped' });
  }

  /**
   * Get the list of registered task names.
   * @returns {string[]}
   */
  getTaskNames() {
    return [...this._tasks.keys()];
  }

  /**
   * Check if the scheduler is currently running.
   * @returns {boolean}
   */
  isRunning() {
    return this._running;
  }

  // ── Internal helpers ──

  /** @private */
  _startTask(name) {
    const task = this._tasks.get(name);
    if (!task) return;

    const tick = async () => {
      if (task.options.runDuringMarketHoursOnly && !isMarketHours()) {
        return; // skip this tick
      }

      try {
        await task.fn();
      } catch (err) {
        logger.error({
          message: `Scheduler task "${name}" failed`,
          error: err.message,
          stack: err.stack,
        });
      }
    };

    task.timerId = setInterval(tick, task.intervalMs);
  }

  /** @private */
  _clearTask(name) {
    const task = this._tasks.get(name);
    if (task?.timerId) {
      clearInterval(task.timerId);
      task.timerId = null;
    }
  }
}

export { Scheduler, isMarketHours };
export default Scheduler;
