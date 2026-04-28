// CRUD operations for the settings table (JSON blob per user per key)
// Validates: Requirements 7.3

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Get a setting value for a user by key.
 * @param {number} userId
 * @param {string} key
 * @returns {*} Parsed JSON value
 */
export function get(userId, key) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM settings WHERE user_id = ? AND key = ?').get(userId, key);
  if (!row) throw new NotFoundError('Setting');
  return mapRow(row);
}

/**
 * Get all settings for a user.
 * @param {number} userId
 * @returns {Array<{ id: number, userId: number, key: string, value: *, updatedAt: string }>}
 */
export function getAllForUser(userId) {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM settings WHERE user_id = ? ORDER BY key').all(userId);
  return rows.map(mapRow);
}

/**
 * Set (upsert) a setting value for a user.
 * @param {number} userId
 * @param {string} key
 * @param {*} value - Will be JSON.stringify'd
 * @returns {{ id: number, userId: number, key: string, value: *, updatedAt: string }}
 */
export function set(userId, key, value) {
  const db = getDb();
  const jsonValue = JSON.stringify(value);

  db.prepare(
    `INSERT INTO settings (user_id, key, value)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(userId, key, jsonValue);

  return get(userId, key);
}

/**
 * Remove a setting for a user.
 * @param {number} userId
 * @param {string} key
 * @returns {boolean}
 */
export function remove(userId, key) {
  const db = getDb();
  const result = db.prepare('DELETE FROM settings WHERE user_id = ? AND key = ?').run(userId, key);
  if (result.changes === 0) throw new NotFoundError('Setting');
  return true;
}

/** Map a DB row to a setting object, parsing the JSON value. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    key: row.key,
    value: JSON.parse(row.value),
    updatedAt: row.updated_at,
  };
}
