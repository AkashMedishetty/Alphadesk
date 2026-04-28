// CRUD operations for the trades table with pagination, status filtering, sequential ID generation
// Validates: Requirements 7.4, 7.7

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Generate the next sequential trade ID (TRD-001, TRD-002, ...).
 * @returns {string}
 */
export function nextId() {
  const db = getDb();
  const row = db.prepare(
    `SELECT id FROM trades ORDER BY CAST(SUBSTR(id, 5) AS INTEGER) DESC LIMIT 1`
  ).get();

  if (!row) return 'TRD-001';

  const num = parseInt(row.id.slice(4), 10) + 1;
  return `TRD-${String(num).padStart(3, '0')}`;
}

/**
 * Create a new trade.
 * @param {Object} data
 * @returns {Object} The created trade
 */
export function create(data) {
  const db = getDb();
  const id = data.id || nextId();

  db.prepare(
    `INSERT INTO trades (id, user_id, signal_id, instrument, direction, action, lots, lot_size,
      entry, target, stop_loss, exit_price, gross_pnl, brokerage, stt, transaction_charges,
      gst, sebi_fee, stamp_duty, net_pnl, status, broker)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    data.userId,
    data.signalId ?? null,
    data.instrument,
    data.direction,
    data.action,
    data.lots,
    data.lotSize,
    data.entry,
    data.target ?? null,
    data.stopLoss ?? null,
    data.exitPrice ?? null,
    data.grossPnl ?? null,
    data.brokerage ?? 0,
    data.stt ?? 0,
    data.transactionCharges ?? 0,
    data.gst ?? 0,
    data.sebiFee ?? 0,
    data.stampDuty ?? 0,
    data.netPnl ?? null,
    data.status ?? 'OPEN',
    data.broker ?? 'paper',
  );

  return findById(id);
}

/**
 * Find a trade by ID.
 * @param {string} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM trades WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Trade');
  return mapRow(row);
}

/**
 * List trades for a user with pagination and optional status filtering.
 * @param {number} userId
 * @param {{ page?: number, pageSize?: number, status?: string }} options
 * @returns {{ items: Array, total: number, page: number, pageSize: number }}
 */
export function findByUser(userId, { page = 1, pageSize = 20, status } = {}) {
  const db = getDb();
  const offset = (page - 1) * pageSize;

  let whereClause = 'WHERE user_id = ?';
  const params = [userId];

  if (status) {
    whereClause += ' AND status = ?';
    params.push(status);
  }

  const total = db.prepare(
    `SELECT COUNT(*) as cnt FROM trades ${whereClause}`
  ).get(...params).cnt;

  const rows = db.prepare(
    `SELECT * FROM trades ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset);

  return {
    items: rows.map(mapRow),
    total,
    page,
    pageSize,
  };
}

/**
 * Find trades by signal ID.
 * @param {string} signalId
 * @returns {Array}
 */
export function findBySignal(signalId) {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM trades WHERE signal_id = ? ORDER BY created_at DESC').all(signalId);
  return rows.map(mapRow);
}

/**
 * Update a trade (e.g., close it with exit price and P&L).
 * @param {string} id
 * @param {Object} data
 * @returns {Object} The updated trade
 */
export function update(id, data) {
  const db = getDb();
  findById(id); // ensure exists

  const fields = [];
  const values = [];

  if (data.status !== undefined) { fields.push('status = ?'); values.push(data.status); }
  if (data.exitPrice !== undefined) { fields.push('exit_price = ?'); values.push(data.exitPrice); }
  if (data.grossPnl !== undefined) { fields.push('gross_pnl = ?'); values.push(data.grossPnl); }
  if (data.brokerage !== undefined) { fields.push('brokerage = ?'); values.push(data.brokerage); }
  if (data.stt !== undefined) { fields.push('stt = ?'); values.push(data.stt); }
  if (data.transactionCharges !== undefined) { fields.push('transaction_charges = ?'); values.push(data.transactionCharges); }
  if (data.gst !== undefined) { fields.push('gst = ?'); values.push(data.gst); }
  if (data.sebiFee !== undefined) { fields.push('sebi_fee = ?'); values.push(data.sebiFee); }
  if (data.stampDuty !== undefined) { fields.push('stamp_duty = ?'); values.push(data.stampDuty); }
  if (data.netPnl !== undefined) { fields.push('net_pnl = ?'); values.push(data.netPnl); }
  if (data.closedAt !== undefined) { fields.push('closed_at = ?'); values.push(data.closedAt); }

  if (fields.length === 0) return findById(id);

  values.push(id);
  db.prepare(`UPDATE trades SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

/**
 * Delete a trade by ID.
 * @param {string} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM trades WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Trade');
  return true;
}

/** Map a DB row to a trade object. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    signalId: row.signal_id,
    instrument: row.instrument,
    direction: row.direction,
    action: row.action,
    lots: row.lots,
    lotSize: row.lot_size,
    entry: row.entry,
    target: row.target,
    stopLoss: row.stop_loss,
    exitPrice: row.exit_price,
    grossPnl: row.gross_pnl,
    brokerage: row.brokerage,
    stt: row.stt,
    transactionCharges: row.transaction_charges,
    gst: row.gst,
    sebiFee: row.sebi_fee,
    stampDuty: row.stamp_duty,
    netPnl: row.net_pnl,
    status: row.status,
    broker: row.broker,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}
