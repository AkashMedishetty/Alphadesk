// CRUD operations for the analysis_sessions table with pagination
// Validates: Requirements 7.5

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Create a new analysis session.
 * @param {{ userId: number, prompt: string, title: string, status?: string }} data
 * @returns {Object} The created session
 */
export function create({ userId, prompt, title, status = 'running' }) {
  const db = getDb();
  const result = db.prepare(
    `INSERT INTO analysis_sessions (user_id, prompt, title, status) VALUES (?, ?, ?, ?)`
  ).run(userId, prompt, title, status);
  return findById(result.lastInsertRowid);
}

/**
 * Find a session by ID with parsed JSON fields.
 * @param {number} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM analysis_sessions WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Session');
  return mapRow(row);
}

/**
 * List sessions for a user with pagination, ordered by created_at DESC.
 * @param {number} userId
 * @param {{ page?: number, pageSize?: number }} options
 * @returns {{ items: Array, total: number, page: number, pageSize: number }}
 */
export function findByUser(userId, { page = 1, pageSize = 20 } = {}) {
  const db = getDb();
  const offset = (page - 1) * pageSize;

  const total = db.prepare(
    'SELECT COUNT(*) as cnt FROM analysis_sessions WHERE user_id = ?'
  ).get(userId).cnt;

  const rows = db.prepare(
    `SELECT * FROM analysis_sessions WHERE user_id = ?
     ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(userId, pageSize, offset);

  return {
    items: rows.map(mapRow),
    total,
    page,
    pageSize,
  };
}

/**
 * Update a session (e.g., set agent_responses, master_signal, risk_verdict, status).
 * @param {number} id
 * @param {Object} data
 * @returns {Object} The updated session
 */
export function update(id, data) {
  const db = getDb();
  findById(id); // ensure exists

  const fields = [];
  const values = [];

  if (data.status !== undefined) { fields.push('status = ?'); values.push(data.status); }
  if (data.agentResponses !== undefined) { fields.push('agent_responses = ?'); values.push(JSON.stringify(data.agentResponses)); }
  if (data.masterSignal !== undefined) { fields.push('master_signal = ?'); values.push(JSON.stringify(data.masterSignal)); }
  if (data.riskVerdict !== undefined) { fields.push('risk_verdict = ?'); values.push(JSON.stringify(data.riskVerdict)); }
  if (data.completedAt !== undefined) { fields.push('completed_at = ?'); values.push(data.completedAt); }

  if (fields.length === 0) return findById(id);

  values.push(id);
  db.prepare(`UPDATE analysis_sessions SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

/**
 * Delete a session by ID.
 * @param {number} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM analysis_sessions WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Session');
  return true;
}

/** Map a DB row to a session object, parsing JSON fields. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    prompt: row.prompt,
    title: row.title,
    status: row.status,
    agentResponses: row.agent_responses ? JSON.parse(row.agent_responses) : null,
    masterSignal: row.master_signal ? JSON.parse(row.master_signal) : null,
    riskVerdict: row.risk_verdict ? JSON.parse(row.risk_verdict) : null,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}
