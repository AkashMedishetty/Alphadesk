import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NotificationService, NOTIFICATION_TYPES } from '../../services/notifications.js';

// ── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: vi.fn().mockResolvedValue({ statusCode: 201 }),
  },
}));

vi.mock('../../db/repositories/notificationRepo.js', () => ({
  create: vi.fn(({ userId, title, body, type }) => ({
    id: 1,
    userId,
    title,
    body,
    type,
    read: false,
    createdAt: '2025-01-01T00:00:00.000Z',
  })),
  findByUser: vi.fn((userId, limit) => [
    { id: 2, userId, title: 'Older', body: 'old', type: 'signal', read: true, createdAt: '2024-12-31T00:00:00.000Z' },
    { id: 1, userId, title: 'Newer', body: 'new', type: 'trade', read: false, createdAt: '2025-01-01T00:00:00.000Z' },
  ]),
}));

vi.mock('../../db/repositories/settingsRepo.js', () => ({
  get: vi.fn(),
}));

vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Re-import mocked modules so we can inspect calls
import webpush from 'web-push';
import * as notificationRepo from '../../db/repositories/notificationRepo.js';
import * as settingsRepo from '../../db/repositories/settingsRepo.js';
import logger from '../../utils/logger.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

const VAPID_OPTS = {
  vapidPublicKey: 'BNtest-public-key-placeholder-value-1234567890',
  vapidPrivateKey: 'test-private-key-placeholder-value',
  vapidEmail: 'test@example.com',
};

const PUSH_SUBSCRIPTION = {
  endpoint: 'https://push.example.com/sub/abc',
  keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
};

// ── Tests ────────────────────────────────────────────────────────────────────

describe('NotificationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── Constructor ──────────────────────────────────────────────────────────

  describe('constructor', () => {
    it('configures VAPID when all keys are provided', () => {
      const svc = new NotificationService(VAPID_OPTS);
      expect(webpush.setVapidDetails).toHaveBeenCalledWith(
        'mailto:test@example.com',
        VAPID_OPTS.vapidPublicKey,
        VAPID_OPTS.vapidPrivateKey,
      );
      expect(svc._vapidConfigured).toBe(true);
    });

    it('does not configure VAPID when keys are missing', () => {
      const svc = new NotificationService();
      expect(webpush.setVapidDetails).not.toHaveBeenCalled();
      expect(svc._vapidConfigured).toBe(false);
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('VAPID keys not configured'),
      );
    });

    it('handles VAPID configuration errors gracefully', () => {
      webpush.setVapidDetails.mockImplementationOnce(() => {
        throw new Error('bad key');
      });
      const svc = new NotificationService(VAPID_OPTS);
      expect(svc._vapidConfigured).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Failed to configure VAPID details' }),
      );
    });
  });

  // ── send() ───────────────────────────────────────────────────────────────

  describe('send()', () => {
    it('stores the notification in the DB and returns the record', async () => {
      const svc = new NotificationService(); // no VAPID
      const result = await svc.send(42, { title: 'Signal', body: 'NIFTY BULL', type: 'signal' });

      expect(notificationRepo.create).toHaveBeenCalledWith({
        userId: 42,
        title: 'Signal',
        body: 'NIFTY BULL',
        type: 'signal',
      });
      expect(result).toMatchObject({
        id: 1,
        userId: 42,
        title: 'Signal',
        body: 'NIFTY BULL',
        type: 'signal',
        read: false,
      });
    });

    it('sends a browser push when VAPID is configured and user has a subscription', async () => {
      settingsRepo.get.mockReturnValue({ value: PUSH_SUBSCRIPTION });
      const svc = new NotificationService(VAPID_OPTS);

      await svc.send(1, { title: 'Trade Closed', body: 'NIFTY +500', type: 'trade' });

      expect(webpush.sendNotification).toHaveBeenCalledWith(
        PUSH_SUBSCRIPTION,
        JSON.stringify({ title: 'Trade Closed', body: 'NIFTY +500', type: 'trade' }),
      );
    });

    it('does not attempt push when VAPID is not configured', async () => {
      const svc = new NotificationService(); // no VAPID
      await svc.send(1, { title: 'Test', body: 'body', type: 'error' });

      expect(webpush.sendNotification).not.toHaveBeenCalled();
    });

    it('does not attempt push when user has no subscription', async () => {
      settingsRepo.get.mockImplementation(() => {
        throw new Error('Setting not found');
      });
      const svc = new NotificationService(VAPID_OPTS);

      await svc.send(1, { title: 'Test', body: 'body', type: 'signal' });

      expect(webpush.sendNotification).not.toHaveBeenCalled();
    });

    it('logs a warning but does not throw when push delivery fails', async () => {
      settingsRepo.get.mockReturnValue({ value: PUSH_SUBSCRIPTION });
      webpush.sendNotification.mockRejectedValueOnce(new Error('push failed'));

      const svc = new NotificationService(VAPID_OPTS);
      const result = await svc.send(1, { title: 'CB', body: 'Circuit breaker', type: 'circuit_breaker' });

      // Notification is still stored
      expect(result).toMatchObject({ id: 1, type: 'circuit_breaker' });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Browser push notification failed' }),
      );
    });

    it('rejects invalid notification types', async () => {
      const svc = new NotificationService();
      await expect(
        svc.send(1, { title: 'Bad', body: 'body', type: 'invalid_type' }),
      ).rejects.toThrow('Invalid notification type');
    });

    it('supports all four valid notification types', async () => {
      const svc = new NotificationService();
      for (const type of NOTIFICATION_TYPES) {
        const result = await svc.send(1, { title: 'T', body: 'B', type });
        expect(result.type).toBe(type);
      }
    });
  });

  // ── getRecent() ──────────────────────────────────────────────────────────

  describe('getRecent()', () => {
    it('returns notifications from the repo with default limit', async () => {
      const svc = new NotificationService();
      const results = await svc.getRecent(42);

      expect(notificationRepo.findByUser).toHaveBeenCalledWith(42, 50);
      expect(results).toHaveLength(2);
    });

    it('passes a custom limit to the repo', async () => {
      const svc = new NotificationService();
      await svc.getRecent(42, 10);

      expect(notificationRepo.findByUser).toHaveBeenCalledWith(42, 10);
    });
  });

  // ── _getPushSubscription() ───────────────────────────────────────────────

  describe('_getPushSubscription()', () => {
    it('returns the subscription when stored in settings', () => {
      settingsRepo.get.mockReturnValue({ value: PUSH_SUBSCRIPTION });
      const svc = new NotificationService();

      const sub = svc._getPushSubscription(1);
      expect(sub).toEqual(PUSH_SUBSCRIPTION);
      expect(settingsRepo.get).toHaveBeenCalledWith(1, 'push_subscription');
    });

    it('returns null when no subscription is stored', () => {
      settingsRepo.get.mockImplementation(() => {
        throw new Error('Setting not found');
      });
      const svc = new NotificationService();

      const sub = svc._getPushSubscription(1);
      expect(sub).toBeNull();
    });
  });

  // ── NOTIFICATION_TYPES ───────────────────────────────────────────────────

  describe('NOTIFICATION_TYPES', () => {
    it('contains exactly the four expected types', () => {
      expect(NOTIFICATION_TYPES).toEqual(['signal', 'trade', 'circuit_breaker', 'error']);
    });
  });
});
