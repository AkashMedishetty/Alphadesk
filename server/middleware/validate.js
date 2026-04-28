// Schema-based request body validation middleware
// Validates: Requirements 10.1, 10.2

import { ValidationError } from '../utils/errors.js';

/**
 * Factory function that returns Express middleware for validating request bodies
 * against a simple schema definition.
 *
 * @param {Object} schema - Object describing expected fields and their types.
 *   Each key is a field name; value is { type: string, required?: boolean }.
 *   Supported types: 'string', 'number', 'boolean', 'object', 'array'.
 * @returns {Function} Express middleware
 *
 * @example
 *   validate({
 *     prompt: { type: 'string', required: true },
 *     model: { type: 'string' },
 *   })
 */
export function validate(schema) {
  return (req, res, next) => {
    const body = req.body;
    const errors = [];

    if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
      return next(new ValidationError('Request body must be a JSON object'));
    }

    for (const [field, rules] of Object.entries(schema)) {
      const value = body[field];

      // Check required fields
      if (rules.required && (value === undefined || value === null)) {
        errors.push(`${field} is required`);
        continue;
      }

      // Skip type check if field is not present and not required
      if (value === undefined || value === null) {
        continue;
      }

      // Type validation
      if (rules.type) {
        const actualType = Array.isArray(value) ? 'array' : typeof value;
        if (actualType !== rules.type) {
          errors.push(`${field} must be of type ${rules.type}`);
        }
      }
    }

    if (errors.length > 0) {
      return next(new ValidationError('Validation failed', errors));
    }

    next();
  };
}
