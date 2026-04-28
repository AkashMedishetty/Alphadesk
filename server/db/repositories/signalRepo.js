// CRUD operations for the signals table with pagination, status filtering, sequential ID generation
// Validates: Requirements 7.3, 7.4

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Generate the next sequential signal ID (SIG-001, SIG-002, ...).
 * @returns {string}
 */
export function nextId() {
  const db = getDb();
  const row = db.prepare(
    `SELECT id FROM signals ORDER BY CAST(SUBSTR(id, 5) AS INTEGER) DESC LIMIT 1`
  ).get();

  if (!row) return 'SIG-001';

  const num = parseInt(row.id.slice(4), 10) + 1;
  return `SIG-${String(num).padStart(3, '0')}`;
}

/**
 * Create a new signal.
 * @param {Object} data
 * @returns {Object} The created signal
 */
export function create(data) {
  const db = getDb();
  const id = data.id || nextId();

  db.prepare(
    `INSERT INTO signals (id, user_id, session_id, direction, instrument, action, entry, target, stop_loss,
      confidence, consensus, total_agents, reasoning, dissent, explainability, risk_verdict, risk_reason, status, pnl)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    data.userId,
    data.sessionId ?? null,
    data.direction,
    data.instrument,
    data.action,
    data.entry,
    data.target,
    data.stopLoss,
    data.confidence,
    data.consensus,
    data.totalAgents ?? 11,
    data.reasoning ?? null,
    data.dissent ?? null,
    data.explainability ? JSON.stringify(data.explainability) : null,
    data.riskVerdict,
    data.riskReason ?? null,
    data.status ?? 'ACTIVE',
    data.pnl ?? null,
  );

  return findById(id);
}

/**
 * Find a signal by ID.
 * @param {string} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM signals WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Signal');
  return mapRow(row);
}

/**
 * List signals for a user with pagination and optional status filtering.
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
    `SELECT COUNT(*) as cnt FROM signals ${whereClause}`
  ).get(...params).cnt;

  const rows = db.prepare(
    `SELECT * FROM signals ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset);

  return {
    items: rows.map(mapRow),
    total,
    page,
    pageSize,
  };
}

/**
 * Update a signal.
 * @param {string} id
 * @param {Object} data
 * @returns {Object} The updated signal
 */
export function update(id, data) {
  const db = getDb();
  findById(id); // ensure exists

  const fields = [];
  const values = [];

  if (data.status !== undefined) { fields.push('status = ?'); values.push(data.status); }
  if (data.pnl !== undefined) { fields.push('pnl = ?'); values.push(data.pnl); }
  if (data.riskVerdict !== undefined) { fields.push('risk_verdict = ?'); values.push(data.riskVerdict); }
  if (data.riskReason !== undefined) { fields.push('risk_reason = ?'); values.push(data.riskReason); }

  if (fields.length === 0) return findById(id);

  values.push(id);
  db.prepare(`UPDATE signals SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

/**
 * Delete a signal by ID.
 * @param {string} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM signals WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Signal');
  return true;
}

/** Map a DB row to a signal object. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    sessionId: row.session_id,
    direction: row.direction,
    instrument: row.instrument,
    action: row.action,
    entry: row.entry,
    target: row.target,
    stopLoss: row.stop_loss,
    confidence: row.confidence,
    consensus: row.consensus,
    totalAgents: row.total_agents,
    reasoning: row.reasoning,
    dissent: row.dissent,
    explainability: row.explainability ? JSON.parse(row.explainability) : null,
    riskVerdict: row.risk_verdict,
    riskReason: row.risk_reason,
    status: row.status,
    pnl: row.pnl,
    createdAt: row.created_at,
  };
}
