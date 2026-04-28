// Custom error classes for consistent API error handling
// Validates: Requirements 10.2

/**
 * Base application error. All custom errors extend this.
 * - statusCode: HTTP status code to return
 * - details: optional additional context (validation errors, etc.)
 * - isOperational: true for expected errors (vs programming bugs)
 */
class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, 400, details);
    this.name = 'ValidationError';
  }
}

class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401);
    this.name = 'AuthenticationError';
  }
}

class NotFoundError extends AppError {
  constructor(resource) {
    super(`${resource} not found`, 404);
    this.name = 'NotFoundError';
  }
}

class RateLimitError extends AppError {
  constructor() {
    super('Rate limit exceeded', 429);
    this.name = 'RateLimitError';
  }
}

class ProviderError extends AppError {
  constructor(provider, message) {
    super(`${provider}: ${message}`, 502);
    this.name = 'ProviderError';
  }
}

export {
  AppError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  ProviderError,
};
