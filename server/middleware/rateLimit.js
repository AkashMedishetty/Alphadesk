// Concurrent request rate limiter for /api/analyze
// Validates: Requirements 10.3

import { RateLimitError } from '../utils/errors.js';

/**
 * Creates a concurrent-request rate limiter.
 * Tracks in-flight requests per user and rejects with HTTP 429
 * when the limit is exceeded.
 *
 * @param {Object} options
 * @param {number} [options.maxConcurrent=5] - Maximum concurrent requests per user
 * @returns {Function} Express middleware
 */
export function concurrentRateLimit({ maxConcurrent = 5 } = {}) {
  // Map<userId, number> — tracks active concurrent requests per user
  const activeRequests = new Map();

  return (req, res, next) => {
    // Use authenticated user id, fall back to IP for unauthenticated requests
    const userId = req.user?.id ?? req.ip;
    const current = activeRequests.get(userId) || 0;

    if (current >= maxConcurrent) {
      res.set('Retry-After', '30');
      return next(new RateLimitError());
    }

    // Increment active count
    activeRequests.set(userId, current + 1);

    // Decrement when the response finishes (success or error)
    const decrement = () => {
      const count = activeRequests.get(userId) || 1;
      if (count <= 1) {
        activeRequests.delete(userId);
      } else {
        activeRequests.set(userId, count - 1);
      }
    };

    res.on('finish', decrement);
    res.on('close', decrement);

    next();
  };
}

export default concurrentRateLimit;
