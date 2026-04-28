// CRUD operations for the backtests table
// Validates: Requirements 7.3

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Create a new backtest record.
 * @param {Object} data
 * @returns {Object} The created backtest
 */
export function create(data) {
  const db = getDb();
  const result = db.prepare(
    `INSERT INTO backtests (user_id, index_name, start_date, end_date, prompt_template,
      total_trades, win_rate, total_pnl, max_drawdown, sharpe_ratio, profit_factor, results)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    data.userId,
    data.indexName,
    data.startDate,
    data.endDate,
    data.promptTemplate,
    data.totalTrades ?? null,
    data.winRate ?? null,
    data.totalPnl ?? null,
    data.maxDrawdown ?? null,
    data.sharpeRatio ?? null,
    data.profitFactor ?? null,
    data.results ? JSON.stringify(data.results) : null,
  );

  return findById(result.lastInsertRowid);
}

/**
 * Find a backtest by ID.
 * @param {number} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM backtests WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Backtest');
  return mapRow(row);
}

/**
 * List backtests for a user, ordered by created_at DESC.
 * @param {number} userId
 * @returns {Array}
 */
export function findByUser(userId) {
  const db = getDb();
  const rows = db.prepare(
    'SELECT * FROM backtests WHERE user_id = ? ORDER BY created_at DESC'
  ).all(userId);
  return rows.map(mapRow);
}

/**
 * Update a backtest record (e.g., fill in results after completion).
 * @param {number} id
 * @param {Object} data
 * @returns {Object} The updated backtest
 */
export function update(id, data) {
  const db = getDb();
  findById(id); // ensure exists

  const fields = [];
  const values = [];

  if (data.totalTrades !== undefined) { fields.push('total_trades = ?'); values.push(data.totalTrades); }
  if (data.winRate !== undefined) { fields.push('win_rate = ?'); values.push(data.winRate); }
  if (data.totalPnl !== undefined) { fields.push('total_pnl = ?'); values.push(data.totalPnl); }
  if (data.maxDrawdown !== undefined) { fields.push('max_drawdown = ?'); values.push(data.maxDrawdown); }
  if (data.sharpeRatio !== undefined) { fields.push('sharpe_ratio = ?'); values.push(data.sharpeRatio); }
  if (data.profitFactor !== undefined) { fields.push('profit_factor = ?'); values.push(data.profitFactor); }
  if (data.results !== undefined) { fields.push('results = ?'); values.push(JSON.stringify(data.results)); }

  if (fields.length === 0) return findById(id);

  values.push(id);
  db.prepare(`UPDATE backtests SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

/**
 * Delete a backtest by ID.
 * @param {number} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM backtests WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Backtest');
  return true;
}

/** Map a DB row to a backtest object, parsing JSON results. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    indexName: row.index_name,
    startDate: row.start_date,
    endDate: row.end_date,
    promptTemplate: row.prompt_template,
    totalTrades: row.total_trades,
    winRate: row.win_rate,
    totalPnl: row.total_pnl,
    maxDrawdown: row.max_drawdown,
    sharpeRatio: row.sharpe_ratio,
    profitFactor: row.profit_factor,
    results: row.results ? JSON.parse(row.results) : null,
    createdAt: row.created_at,
  };
}
