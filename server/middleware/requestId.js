// Request ID generation middleware
// Validates: Requirements 10.10, 17.4

import crypto from 'node:crypto';

/**
 * Express middleware that ensures every request has a unique ID.
 * - Reuses the incoming `x-request-id` header if present.
 * - Otherwise generates a new UUID via crypto.randomUUID().
 * - Stores the ID on `req.id` and echoes it back in the response header.
 */
export function requestId(req, res, next) {
  const id = req.headers['x-request-id'] || crypto.randomUUID();
  req.id = id;
  res.set('x-request-id', id);
  next();
}
