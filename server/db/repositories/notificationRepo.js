// CRUD operations for the notifications table
// Validates: Requirements 7.3

import { getDb } from '../database.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Create a new notification.
 * @param {{ userId: number, title: string, body: string, type: string }} data
 * @returns {Object} The created notification
 */
export function create({ userId, title, body, type }) {
  const db = getDb();
  const result = db.prepare(
    `INSERT INTO notifications (user_id, title, body, type) VALUES (?, ?, ?, ?)`
  ).run(userId, title, body, type);
  return findById(result.lastInsertRowid);
}

/**
 * Find a notification by ID.
 * @param {number} id
 * @returns {Object}
 */
export function findById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
  if (!row) throw new NotFoundError('Notification');
  return mapRow(row);
}

/**
 * Get recent notifications for a user, ordered by created_at DESC.
 * @param {number} userId
 * @param {number} [limit=50]
 * @returns {Array}
 */
export function findByUser(userId, limit = 50) {
  const db = getDb();
  const rows = db.prepare(
    `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`
  ).all(userId, limit);
  return rows.map(mapRow);
}

/**
 * Get unread count for a user.
 * @param {number} userId
 * @returns {number}
 */
export function unreadCount(userId) {
  const db = getDb();
  return db.prepare(
    'SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND read = 0'
  ).get(userId).cnt;
}

/**
 * Mark a notification as read.
 * @param {number} id
 * @returns {Object} The updated notification
 */
export function markRead(id) {
  const db = getDb();
  const result = db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Notification');
  return findById(id);
}

/**
 * Mark all notifications as read for a user.
 * @param {number} userId
 * @returns {number} Number of notifications marked as read
 */
export function markAllRead(userId) {
  const db = getDb();
  const result = db.prepare(
    'UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0'
  ).run(userId);
  return result.changes;
}

/**
 * Delete a notification by ID.
 * @param {number} id
 * @returns {boolean}
 */
export function remove(id) {
  const db = getDb();
  const result = db.prepare('DELETE FROM notifications WHERE id = ?').run(id);
  if (result.changes === 0) throw new NotFoundError('Notification');
  return true;
}

/** Map a DB row to a notification object. */
function mapRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    body: row.body,
    type: row.type,
    read: row.read === 1,
    createdAt: row.created_at,
  };
}
