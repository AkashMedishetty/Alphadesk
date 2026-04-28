// CRUD operations for the agent_metrics table
// Validates: Requirements 12.2

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Get metrics for an agent in a specific time window.
 * @param {string} agentId
 * @param {string} timeWindow - e.g. '7d', '30d', 'all'
 * @returns {Object}
 */
export function getMetrics(agentId, timeWindow) {
  const db = getDb();
  const row = db.prepare(
    'SELECT * FROM agent_metrics WHERE agent_id = ? AND time_window = ?'
  ).get(agentId, timeWindow);
  if (!row) throw new NotFoundError('AgentMetrics');
  return mapRow(row);
}

/**
 * Upsert metrics for an agent in a specific time window.
 * @param {Object} data - { agentId, timeWindow, winRate, totalSignals, correctCalls, avgWinConfidence, avgLossConfidence, pnlContribution, rewardScore, performanceWeight }
 * @returns {Object} The upserted record
 */
export function upsertMetrics(data) {
  const db = getDb();
  db.prepare(
    `INSERT INTO agent_metrics (agent_id, time_window, win_rate, total_signals, correct_calls,
      avg_win_confidence, avg_loss_confidence, pnl_contribution, reward_score, performance_weight, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(agent_id, time_window) DO UPDATE SET
      win_rate = excluded.win_rate,
      total_signals = excluded.total_signals,
      correct_calls = excluded.correct_calls,
      avg_win_confidence = excluded.avg_win_confidence,
      avg_loss_confidence = excluded.avg_loss_confidence,
      pnl_contribution = excluded.pnl_contribution,
      reward_score = excluded.reward_score,
      performance_weight = excluded.performance_weight,
      updated_at = datetime('now')`
  ).run(
    data.agentId,
    data.timeWindow,
    data.winRate ?? null,
    data.totalSignals ?? 0,
    data.correctCalls ?? 0,
    data.avgWinConfidence ?? null,
    data.avgLossConfidence ?? null,
    data.pnlContribution ?? 0,
    data.rewardScore ?? 0.5,
    data.performanceWeight ?? 1.0,
  );

  return getMetrics(data.agentId, data.timeWindow);
}

/**
 * Get leaderboard: all agents ranked by reward score.
 * @param {string} [timeWindow='all'] - Time window to rank by
 * @returns {Array}
 */
export function getLeaderboard(timeWindow = 'all') {
  const db = getDb();
  const rows = db.prepare(
    'SELECT * FROM agent_metrics WHERE time_window = ? ORDER BY reward_score DESC'
  ).all(timeWindow);
  return rows.map(mapRow);
}

/** Map a DB row to a JS object. */
function mapRow(row) {
  return {
    id: row.id,
    agentId: row.agent_id,
    timeWindow: row.time_window,
    winRate: row.win_rate,
    totalSignals: row.total_signals,
    correctCalls: row.correct_calls,
    avgWinConfidence: row.avg_win_confidence,
    avgLossConfidence: row.avg_loss_confidence,
    pnlContribution: row.pnl_contribution,
    rewardScore: row.reward_score,
    performanceWeight: row.performance_weight,
    updatedAt: row.updated_at,
  };
}
