// CRUD operations for the users table
// Validates: Requirements 7.3

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Create a new user.
 * @param {{ username: string, email: string, passwordHash: string }} data
 * @returns {{ id: number, username: string, email: string, createdAt: string, updatedAt: string }}
 */
export function create({ username, email, passwordHash }) {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)`
  );
  const result = stmt.run(username, email, passwordHash);
  return findById(result.lastInsertRowid);
}

/**
 * Find a user by ID.
 * @param {number} id
 * @returns {{ id: number, username: string, email: string, passwordHash: string, createdAt: string, updatedAt: string }}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('User');
  return mapRow(row);
}

/**
 * Find a user by username.
 * @param {string} username
 * @returns {{ id: number, username: string, email: string, passwordHash: string, createdAt: string, updatedAt: string } | null}
 */
export function findByUsername(username) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  return row ? mapRow(row) : null;
}

/**
 * Find a user by email.
 * @param {string} email
 * @returns {{ id: number, username: string, email: string, passwordHash: string, createdAt: string, updatedAt: string } | null}
 */
export function findByEmail(email) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  return row ? mapRow(row) : null;
}

/**
 * Update a user's fields.
 * @param {number} id
 * @param {{ username?: string, email?: string, passwordHash?: string }} data
 * @returns {{ id: number, username: string, email: string, createdAt: string, updatedAt: string }}
 */
export function update(id, data) {
  const db = getDb();
  // Ensure user exists
  findById(id);

  const fields = [];
  const values = [];
  if (data.username !== undefined) { fields.push('username = ?'); values.push(data.username); }
  if (data.email !== undefined) { fields.push('email = ?'); values.push(data.email); }
  if (data.passwordHash !== undefined) { fields.push('password_hash = ?'); values.push(data.passwordHash); }

  if (fields.length === 0) return findById(id);

  fields.push("updated_at = datetime('now')");
  values.push(id);

  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  return findById(id);
}

/**
 * Delete a user by ID.
 * @param {number} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('User');
  return true;
}

/** Map a DB row to a user object. */
function mapRow(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
