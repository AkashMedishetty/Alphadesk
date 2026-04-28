// Price Series Store — collects 1-minute OHLCV candles during market hours,
// aggregates to higher timeframes, persists to DB, prunes old data.
// Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5, 13.6

import logger from '../utils/logger.js';
import { isMarketHours } from '../utils/scheduler.js';
import * as priceSeriesRepo from '../db/repositories/priceSeriesRepo.js';

/** Symbols to collect candles for. */
const SYMBOLS = ['NIFTY', 'BANKNIFTY'];

/** Map symbol to the key used in MarketDataService.getLiveIndices() response. */
const SYMBOL_INDEX_MAP = {
  NIFTY: 'NIFTY 50',
  BANKNIFTY: 'BANK NIFTY',
};

/** Aggregation intervals in minutes. */
const AGGREGATION_INTERVALS = [5, 15, 60];

/** Retention limits in trading days per interval. */
const RETENTION_DAYS = {
  '1m': 5,
  '5m': 20,
  '15m': 60,
  '1h': 200,
};

/** Persist to DB every N ticks (each tick = 60s, so 5 ticks = 5 minutes). */
const PERSIST_INTERVAL_TICKS = 5;

/** Max consecutive missing ticks before interpolation warning. */
const MAX_MISSING_BEFORE_WARN = 2;

class PriceSeriesStore {
  /**
   * @param {Object} deps
   * @param {Object} deps.marketDataService - MarketDataService instance
   * @param {Object} [deps.scheduler] - Scheduler instance (optional, for registration)
   * @param {Object} [deps.repo] - priceSeriesRepo override (for testing)
   * @param {Function} [deps.isMarketHoursFn] - override for testing
   */
  constructor({ marketDataService, scheduler, repo, isMarketHoursFn } = {}) {
    this._marketDataService = marketDataService;
    this._scheduler = scheduler;
    this._repo = repo || priceSeriesRepo;
    this._isMarketHoursFn = isMarketHoursFn || isMarketHours;

    /**
     * In-memory buffer: { [symbol]: { '1m': [...candles], '5m': [...], '15m': [...], '1h': [...] } }
     * Candles are stored oldest-first (ascending timestamp).
     */
    this._buffer = {};
    for (const symbol of SYMBOLS) {
      this._buffer[symbol] = { '1m': [], '5m': [], '15m': [], '1h': [] };
    }

    /** Last known price per symbol (for interpolation). */
    this._lastKnownPrice = {};

    /** Consecutive missing data count per symbol. */
    this._missingCount = {};

    /** Tick counter for persist scheduling. */
    this._tickCount = 0;

    /** Whether initial load from DB has been done. */
    this._loaded = false;
  }

  /**
   * Initialize: load from DB and register with scheduler.
   */
  async init() {
    await this._loadFromDb();

    if (this._scheduler) {
      this._scheduler.register(
        'priceSeriesCollect',
        () => this.collectTick(),
        60_000,
        { runDuringMarketHoursOnly: true }
      );
    }
  }

  /**
   * Collect a single tick — called every 60 seconds during market hours.
   * Fetches current price from MarketDataService, creates 1m candle,
   * aggregates to higher timeframes, and periodically persists.
   */
  async collectTick() {
    if (!this._loaded) {
      await this._loadFromDb();
    }

    try {
      const { data } = await this._marketDataService.getLiveIndices();
      const now = new Date();
      const timestamp = this._floorToMinute(now).toISOString();

      for (const symbol of SYMBOLS) {
        const indexKey = SYMBOL_INDEX_MAP[symbol];
        const indexData = data?.[indexKey];

        if (!indexData || indexData.price === 0) {
          // Missing data handling
          this._missingCount[symbol] = (this._missingCount[symbol] || 0) + 1;

          if (this._missingCount[symbol] >= MAX_MISSING_BEFORE_WARN) {
            logger.warn({
              message: `Price data missing for ${symbol} for ${this._missingCount[symbol]} consecutive minutes`,
            });
          }

          // Interpolate with last known price
          const lastPrice = this._lastKnownPrice[symbol];
          if (lastPrice) {
            const candle = {
              symbol,
              interval: '1m',
              open: lastPrice,
              high: lastPrice,
              low: lastPrice,
              close: lastPrice,
              volume: 0,
              timestamp,
            };
            this._buffer[symbol]['1m'].push(candle);
          }
          continue;
        }

        // Reset missing counter on successful data
        this._missingCount[symbol] = 0;
        const price = indexData.price;
        this._lastKnownPrice[symbol] = price;

        // Create 1m candle (since we only get a single price per tick, OHLC are all the same)
        const candle = {
          symbol,
          interval: '1m',
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
          timestamp,
        };

        this._buffer[symbol]['1m'].push(candle);
      }

      // Aggregate to higher timeframes
      this._aggregateAll();

      // Persist every PERSIST_INTERVAL_TICKS
      this._tickCount++;
      if (this._tickCount >= PERSIST_INTERVAL_TICKS) {
        this._tickCount = 0;
        await this._persistToDb();
        this._pruneOldData();
      }
    } catch (err) {
      logger.error({ message: 'PriceSeriesStore collectTick failed', error: err.message });
    }
  }

  /**
   * Get candles for a symbol and interval.
   * @param {string} symbol - 'NIFTY' or 'BANKNIFTY'
   * @param {string} interval - '1m', '5m', '15m', '1h'
   * @param {number} [count=200] - Number of most recent candles to return
   * @returns {Array} Candles array (most recent last)
   */
  getCandles(symbol, interval, count = 200) {
    const buf = this._buffer[symbol]?.[interval];
    if (!buf || buf.length === 0) return [];
    const start = Math.max(0, buf.length - count);
    return buf.slice(start);
  }

  /**
   * Aggregate 1m candles to a target interval.
   * @param {Array} candles1m - Array of 1m candles (oldest first)
   * @param {number} targetIntervalMinutes - Target interval in minutes (5, 15, 60)
   * @returns {Array} Aggregated candles
   */
  _aggregate(candles1m, targetIntervalMinutes) {
    if (!candles1m || candles1m.length === 0) return [];

    const result = [];
    let bucket = [];
    let bucketStart = null;

    for (const candle of candles1m) {
      const candleTime = new Date(candle.timestamp);
      const flooredTime = this._floorToInterval(candleTime, targetIntervalMinutes);

      if (bucketStart === null) {
        bucketStart = flooredTime.getTime();
      }

      if (flooredTime.getTime() !== bucketStart) {
        // Flush current bucket
        if (bucket.length > 0) {
          result.push(this._mergeCandles(bucket, targetIntervalMinutes));
        }
        bucket = [candle];
        bucketStart = flooredTime.getTime();
      } else {
        bucket.push(candle);
      }
    }

    // Flush last bucket
    if (bucket.length > 0) {
      result.push(this._mergeCandles(bucket, targetIntervalMinutes));
    }

    return result;
  }

  /**
   * Merge a group of candles into a single OHLCV candle.
   * Standard rules: first open, max high, min low, last close, sum volume.
   */
  _mergeCandles(candles, targetIntervalMinutes) {
    const symbol = candles[0].symbol;
    const intervalLabel = targetIntervalMinutes === 60 ? '1h' : `${targetIntervalMinutes}m`;
    const timestamp = this._floorToInterval(new Date(candles[0].timestamp), targetIntervalMinutes).toISOString();

    return {
      symbol,
      interval: intervalLabel,
      open: candles[0].open,
      high: Math.max(...candles.map((c) => c.high)),
      low: Math.min(...candles.map((c) => c.low)),
      close: candles[candles.length - 1].close,
      volume: candles.reduce((sum, c) => sum + (c.volume || 0), 0),
      timestamp,
    };
  }

  /**
   * Run aggregation for all symbols and intervals.
   */
  _aggregateAll() {
    for (const symbol of SYMBOLS) {
      const candles1m = this._buffer[symbol]['1m'];
      if (candles1m.length === 0) continue;

      for (const intervalMin of AGGREGATION_INTERVALS) {
        const intervalLabel = intervalMin === 60 ? '1h' : `${intervalMin}m`;
        this._buffer[symbol][intervalLabel] = this._aggregate(candles1m, intervalMin);
      }
    }
  }

  /**
   * Persist all in-memory candles to DB.
   */
  async _persistToDb() {
    try {
      const allCandles = [];

      for (const symbol of SYMBOLS) {
        for (const interval of ['1m', '5m', '15m', '1h']) {
          const candles = this._buffer[symbol][interval];
          for (const c of candles) {
            allCandles.push({
              symbol: c.symbol,
              interval: c.interval || interval,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
              volume: c.volume || 0,
              timestamp: c.timestamp,
            });
          }
        }
      }

      if (allCandles.length > 0) {
        this._repo.insertBatch(allCandles);
        logger.debug({ message: `PriceSeriesStore persisted ${allCandles.length} candles to DB` });
      }
    } catch (err) {
      logger.error({ message: 'PriceSeriesStore persist failed', error: err.message });
    }
  }

  /**
   * Load candles from DB on startup, resume from last timestamp.
   */
  async _loadFromDb() {
    try {
      for (const symbol of SYMBOLS) {
        for (const interval of ['1m', '5m', '15m', '1h']) {
          const count = interval === '1m' ? 2000 : interval === '5m' ? 1000 : 500;
          const rows = this._repo.getCandles(symbol, interval, count);
          // getCandles returns DESC order, reverse to oldest-first
          // Use slice() to ensure we get a fresh array copy
          this._buffer[symbol][interval] = [...rows].reverse();

          // Set last known price from most recent 1m candle
          if (interval === '1m' && rows.length > 0) {
            this._lastKnownPrice[symbol] = rows[0].close; // rows[0] is most recent (before reverse)
          }
        }
      }
      this._loaded = true;
      logger.info({ message: 'PriceSeriesStore loaded candle data from DB' });
    } catch (err) {
      logger.error({ message: 'PriceSeriesStore DB load failed', error: err.message });
      this._loaded = true; // Mark as loaded to avoid retry loops
    }
  }

  /**
   * Prune old data beyond retention limits.
   */
  _pruneOldData() {
    const now = new Date();

    for (const symbol of SYMBOLS) {
      for (const [interval, days] of Object.entries(RETENTION_DAYS)) {
        const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
        const cutoffIso = cutoff.toISOString();

        // Prune in-memory buffer
        const buf = this._buffer[symbol][interval];
        if (buf.length > 0) {
          const idx = buf.findIndex((c) => c.timestamp >= cutoffIso);
          if (idx > 0) {
            this._buffer[symbol][interval] = buf.slice(idx);
          }
        }

        // Prune DB
        try {
          this._repo.pruneOld(symbol, interval, cutoffIso);
        } catch (err) {
          logger.error({ message: `PriceSeriesStore prune failed for ${symbol}/${interval}`, error: err.message });
        }
      }
    }
  }

  /**
   * Floor a date to the nearest minute (UTC).
   */
  _floorToMinute(date) {
    const d = new Date(date);
    d.setUTCSeconds(0, 0);
    return d;
  }

  /**
   * Floor a date to the nearest interval boundary (UTC).
   * @param {Date} date
   * @param {number} intervalMinutes
   * @returns {Date}
   */
  _floorToInterval(date, intervalMinutes) {
    const d = new Date(date);
    d.setUTCSeconds(0, 0);
    d.setUTCMilliseconds(0);
    if (intervalMinutes >= 60) {
      d.setUTCMinutes(0);
    } else {
      const minutes = d.getUTCMinutes();
      const floored = Math.floor(minutes / intervalMinutes) * intervalMinutes;
      d.setUTCMinutes(floored);
    }
    return d;
  }
}

export { PriceSeriesStore, SYMBOLS, RETENTION_DAYS, PERSIST_INTERVAL_TICKS };
export default PriceSeriesStore;
