// Notification routes — GET /api/notifications, PATCH /api/notifications/:id/read, POST /api/notifications/read-all
// Validates: Requirements 13.5, 13.6

import { Router } from 'express';
import * as notificationRepo from '../db/repositories/notificationRepo.js';

const router = Router();

/**
 * GET /api/notifications
 * Returns the last 50 notifications for the authenticated user + unread count.
 */
router.get('/', (req, res, next) => {
  try {
    const userId = req.user.id;
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const notifications = notificationRepo.findByUser(userId, limit);
    const unread = notificationRepo.unreadCount(userId);
    res.json({ notifications, unreadCount: unread });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a single notification as read.
 */
router.patch('/:id/read', (req, res, next) => {
  try {
    const notification = notificationRepo.markRead(Number(req.params.id));
    res.json({ notification });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/notifications/read-all
 * Mark all notifications as read for the authenticated user.
 */
router.post('/read-all', (req, res, next) => {
  try {
    const userId = req.user.id;
    const count = notificationRepo.markAllRead(userId);
    res.json({ markedRead: count });
  } catch (err) {
    next(err);
  }
});

export default router;
