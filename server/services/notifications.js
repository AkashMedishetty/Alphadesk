// Notification Service — browser push via web-push + DB persistence
// Validates: Requirements 13.1, 13.2, 13.3, 13.4

import webpush from 'web-push';
import * as notificationRepo from '../db/repositories/notificationRepo.js';
import * as settingsRepo from '../db/repositories/settingsRepo.js';
import logger from '../utils/logger.js';

/** Valid notification types */
const NOTIFICATION_TYPES = ['signal', 'trade', 'circuit_breaker', 'error'];

/**
 * NotificationService handles browser push notifications and in-app notification storage.
 *
 * - Stores every notification in the DB via notificationRepo
 * - Attempts browser push delivery if the user has a push subscription
 * - Push failures are logged but never thrown (the DB record is the source of truth)
 */
class NotificationService {
  /**
   * @param {Object} [options]
   * @param {string} [options.vapidPublicKey]  - VAPID public key (defaults to env)
   * @param {string} [options.vapidPrivateKey] - VAPID private key (defaults to env)
   * @param {string} [options.vapidEmail]      - VAPID contact email (defaults to env)
   */
  constructor(options = {}) {
    this.vapidPublicKey = options.vapidPublicKey || process.env.VAPID_PUBLIC_KEY || '';
    this.vapidPrivateKey = options.vapidPrivateKey || process.env.VAPID_PRIVATE_KEY || '';
    this.vapidEmail = options.vapidEmail || process.env.VAPID_EMAIL || '';

    this._vapidConfigured = false;

    if (this.vapidPublicKey && this.vapidPrivateKey && this.vapidEmail) {
      try {
        webpush.setVapidDetails(
          `mailto:${this.vapidEmail}`,
          this.vapidPublicKey,
          this.vapidPrivateKey,
        );
        this._vapidConfigured = true;
      } catch (err) {
        logger.warn({ message: 'Failed to configure VAPID details', error: err.message });
      }
    } else {
      logger.info('VAPID keys not configured — browser push notifications disabled');
    }
  }

  /**
   * Send a notification to a user.
   *
   * 1. Persists the notification in the DB
   * 2. Attempts browser push if the user has a stored push subscription
   *
   * @param {number} userId
   * @param {{ title: string, body: string, type: 'signal'|'trade'|'circuit_breaker'|'error' }} notification
   * @returns {Promise<Object>} The created notification record
   */
  async send(userId, { title, body, type }) {
    // Validate type
    if (!NOTIFICATION_TYPES.includes(type)) {
      throw new Error(`Invalid notification type: ${type}. Must be one of: ${NOTIFICATION_TYPES.join(', ')}`);
    }

    // 1. Store in DB
    const record = notificationRepo.create({ userId, title, body, type });

    // 2. Attempt browser push
    if (this._vapidConfigured) {
      try {
        const subscription = this._getPushSubscription(userId);
        if (subscription) {
          const payload = JSON.stringify({ title, body, type });
          await webpush.sendNotification(subscription, payload);
        }
      } catch (err) {
        // Push failure is non-fatal — the notification is already stored in DB
        logger.warn({
          message: 'Browser push notification failed',
          userId,
          error: err.message,
        });
      }
    }

    return record;
  }

  /**
   * Get recent notifications for a user.
   *
   * @param {number} userId
   * @param {number} [limit=50]
   * @returns {Promise<Array<{ id: number, title: string, body: string, type: string, read: boolean, createdAt: string }>>}
   */
  async getRecent(userId, limit = 50) {
    return notificationRepo.findByUser(userId, limit);
  }

  /**
   * Retrieve the user's push subscription from settings, if any.
   * Returns null when no subscription is stored or on error.
   *
   * @param {number} userId
   * @returns {Object|null}
   * @private
   */
  _getPushSubscription(userId) {
    try {
      const setting = settingsRepo.get(userId, 'push_subscription');
      return setting?.value ?? null;
    } catch {
      // NotFoundError or any other issue — no subscription available
      return null;
    }
  }
}

export { NotificationService, NOTIFICATION_TYPES };
export default NotificationService;
