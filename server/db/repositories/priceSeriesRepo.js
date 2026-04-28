// CRUD operations for the price_series table
// Validates: Requirements 12.4

import { getDb } from '../database.js';

/**
 * Insert a single OHLCV candle.
 * Uses INSERT OR REPLACE to handle the UNIQUE constraint on (symbol, interval, timestamp).
 * @param {Object} data - { symbol, interval, open, high, low, close, volume, timestamp }
 * @returns {Object} The inserted candle
 */
export function insertCandle(data) {
  const db = getDb();
  const result = db.prepare(
    `INSERT OR REPLACE INTO price_series (symbol, interval, open, high, low, close, volume, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    data.symbol,
    data.interval,
    data.open,
    data.high,
    data.low,
    data.close,
    data.volume ?? 0,
    data.timestamp,
  );

  return {
    id: result.lastInsertRowid,
    symbol: data.symbol,
    interval: data.interval,
    open: data.open,
    high: data.high,
    low: data.low,
    close: data.close,
    volume: data.volume ?? 0,
    timestamp: data.timestamp,
  };
}

/**
 * Insert multiple candles in a single transaction.
 * @param {Array<Object>} candles - Array of candle objects
 * @returns {number} Number of candles inserted
 */
export function insertBatch(candles) {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO price_series (symbol, interval, open, high, low, close, volume, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertAll = db.transaction((items) => {
    for (const c of items) {
      stmt.run(c.symbol, c.interval, c.open, c.high, c.low, c.close, c.volume ?? 0, c.timestamp);
    }
    return items.length;
  });

  return insertAll(candles);
}

/**
 * Get candles for a symbol and interval, ordered by timestamp descending.
 * @param {string} symbol
 * @param {string} interval - e.g. '1m', '5m', '15m', '1h'
 * @param {number} [count=200] - Max number of candles to return
 * @returns {Array}
 */
export function getCandles(symbol, interval, count = 200) {
  const db = getDb();
  const rows = db.prepare(
    `SELECT * FROM price_series WHERE symbol = ? AND interval = ?
     ORDER BY timestamp DESC LIMIT ?`
  ).all(symbol, interval, count);
  return rows.map(mapRow);
}

/**
 * Prune candles older than a given timestamp for a symbol and interval.
 * @param {string} symbol
 * @param {string} interval
 * @param {string} beforeTimestamp - ISO timestamp; candles older than this are deleted
 * @returns {number} Number of rows deleted
 */
export function pruneOld(symbol, interval, beforeTimestamp) {
  const db = getDb();
  const result = db.prepare(
    'DELETE FROM price_series WHERE symbol = ? AND interval = ? AND timestamp < ?'
  ).run(symbol, interval, beforeTimestamp);
  return result.changes;
}

/** Map a DB row to a JS object. */
function mapRow(row) {
  return {
    id: row.id,
    symbol: row.symbol,
    interval: row.interval,
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
    timestamp: row.timestamp,
  };
}
