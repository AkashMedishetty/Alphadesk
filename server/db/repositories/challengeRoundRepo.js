// CRUD operations for the challenge_rounds table
// Validates: Requirements 12.3

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Create a new challenge round.
 * @param {Object} data - { roundDate, results }
 * @returns {Object} The created round
 */
export function create(data) {
  const db = getDb();
  const resultsJson = typeof data.results === 'string'
    ? data.results
    : JSON.stringify(data.results);

  const result = db.prepare(
    'INSERT INTO challenge_rounds (round_date, results) VALUES (?, ?)'
  ).run(data.roundDate, resultsJson);

  return findById(result.lastInsertRowid);
}

/**
 * Find recent challenge rounds.
 * @param {number} [limit=10]
 * @returns {Array}
 */
export function findRecent(limit = 10) {
  const db = getDb();
  const rows = db.prepare(
    'SELECT * FROM challenge_rounds ORDER BY round_date DESC LIMIT ?'
  ).all(limit);
  return rows.map(mapRow);
}

/**
 * Find a challenge round by date.
 * @param {string} roundDate - e.g. '2024-01-15'
 * @returns {Object}
 */
export function findByDate(roundDate) {
  const db = getDb();
  const row = db.prepare(
    'SELECT * FROM challenge_rounds WHERE round_date = ?'
  ).get(roundDate);
  if (!row) throw new NotFoundError('ChallengeRound');
  return mapRow(row);
}

/**
 * Find a challenge round by ID.
 * @param {number} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM challenge_rounds WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('ChallengeRound');
  return mapRow(row);
}

/** Map a DB row to a JS object. */
function mapRow(row) {
  return {
    id: row.id,
    roundDate: row.round_date,
    results: JSON.parse(row.results),
    createdAt: row.created_at,
  };
}
