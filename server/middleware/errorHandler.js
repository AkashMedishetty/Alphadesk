// Global error handler middleware — mounted as the last middleware in Express
// Validates: Requirements 10.2, 10.10

import crypto from 'node:crypto';
import logger from '../utils/logger.js';

/**
 * Express global error handler.
 * - Operational errors (isOperational === true): log at WARN, return statusCode + message + details.
 * - Programmer / unexpected errors: log full stack at ERROR, return generic 500.
 * - Attaches a request ID for traceability.
 */
export function errorHandler(err, req, res, _next) {
  const requestId = req.id || req.headers['x-request-id'] || crypto.randomUUID();

  if (err.isOperational) {
    logger.warn({
      message: err.message,
      requestId,
      statusCode: err.statusCode,
    });

    return res.status(err.statusCode).json({
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // Unhandled / programmer errors — never leak internals
  logger.error({
    message: err.message,
    requestId,
    stack: err.stack,
  });

  res.status(500).json({ error: 'Internal server error' });
}
