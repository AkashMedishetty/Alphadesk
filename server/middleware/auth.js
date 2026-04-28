// JWT verification middleware
// Validates: Requirements 8.3, 8.4

import jwt from 'jsonwebtoken';
import { AuthenticationError } from '../utils/errors.js';

const JWT_SECRET = process.env.JWT_SECRET || 'alphadesk-dev-secret-change-in-production';
const JWT_EXPIRATION = process.env.JWT_EXPIRATION || '24h';

/**
 * Express middleware that verifies a JWT from the Authorization header.
 * Attaches `req.user = { id, username }` on success.
 * Returns 401 via AuthenticationError if the token is missing, malformed, expired, or invalid.
 */
export function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(new AuthenticationError('Missing or malformed Authorization header'));
  }

  const token = authHeader.slice(7); // strip "Bearer "

  if (!token) {
    return next(new AuthenticationError('Missing token'));
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = { id: decoded.id, username: decoded.username };
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(new AuthenticationError('Token expired'));
    }
    return next(new AuthenticationError('Invalid token'));
  }
}

/**
 * Sign a JWT for the given user payload.
 * @param {{ id: number, username: string }} payload
 * @returns {{ token: string, expiresIn: string }}
 */
export function signToken(payload) {
  const token = jwt.sign(
    { id: payload.id, username: payload.username },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRATION }
  );
  return { token, expiresIn: JWT_EXPIRATION };
}

export { JWT_SECRET, JWT_EXPIRATION };
