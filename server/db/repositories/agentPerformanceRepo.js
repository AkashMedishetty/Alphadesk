// CRUD operations for the agent_performance table
// Validates: Requirements 12.1

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Record an agent's contribution to a signal.
 * @param {Object} data - { agentId, signalId, agentBias, signalDirection, confidenceAtSignal }
 * @returns {Object} The created record
 */
export function recordContribution(data) {
  const db = getDb();
  const result = db.prepare(
    `INSERT INTO agent_performance (agent_id, signal_id, agent_bias, signal_direction, confidence_at_signal)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    data.agentId,
    data.signalId,
    data.agentBias,
    data.signalDirection,
    data.confidenceAtSignal ?? null,
  );

  return findById(result.lastInsertRowid);
}

/**
 * Resolve outcome for all agent contributions on a signal.
 * @param {string} signalId
 * @param {string} outcome - 'WIN' or 'LOSS'
 * @param {number} pnl - Total P&L for the signal
 * @returns {number} Number of records updated
 */
export function resolveOutcome(signalId, outcome, pnl) {
  const db = getDb();
  const rows = db.prepare(
    'SELECT id, agent_bias, signal_direction FROM agent_performance WHERE signal_id = ?'
  ).all(signalId);

  if (rows.length === 0) return 0;

  const pnlPerAgent = pnl / rows.length;

  const stmt = db.prepare(
    'UPDATE agent_performance SET outcome = ?, pnl_contribution = ? WHERE id = ?'
  );

  const updateAll = db.transaction(() => {
    for (const row of rows) {
      stmt.run(outcome, pnlPerAgent, row.id);
    }
  });

  updateAll();
  return rows.length;
}

/**
 * Find performance records by agent ID.
 * @param {string} agentId
 * @param {{ limit?: number }} options
 * @returns {Array}
 */
export function findByAgent(agentId, { limit = 50 } = {}) {
  const db = getDb();
  const rows = db.prepare(
    'SELECT * FROM agent_performance WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?'
  ).all(agentId, limit);
  return rows.map(mapRow);
}

/**
 * Find performance records by signal ID.
 * @param {string} signalId
 * @returns {Array}
 */
export function findBySignal(signalId) {
  const db = getDb();
  const rows = db.prepare(
    'SELECT * FROM agent_performance WHERE signal_id = ? ORDER BY created_at DESC'
  ).all(signalId);
  return rows.map(mapRow);
}

/**
 * Find a single record by ID.
 * @param {number} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM agent_performance WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('AgentPerformance');
  return mapRow(row);
}

/** Map a DB row to a JS object. */
function mapRow(row) {
  return {
    id: row.id,
    agentId: row.agent_id,
    signalId: row.signal_id,
    agentBias: row.agent_bias,
    signalDirection: row.signal_direction,
    outcome: row.outcome,
    pnlContribution: row.pnl_contribution,
    confidenceAtSignal: row.confidence_at_signal,
    createdAt: row.created_at,
  };
}
