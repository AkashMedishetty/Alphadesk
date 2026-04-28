import { describe, it, expect } from 'vitest';
import {
  AppError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  ProviderError,
} from '../../utils/errors.js';

describe('AppError', () => {
  it('creates an error with default status 500', () => {
    const err = new AppError('something broke');
    expect(err.message).toBe('something broke');
    expect(err.statusCode).toBe(500);
    expect(err.details).toBeNull();
    expect(err.isOperational).toBe(true);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('AppError');
  });

  it('accepts custom statusCode and details', () => {
    const err = new AppError('bad', 418, { field: 'teapot' });
    expect(err.statusCode).toBe(418);
    expect(err.details).toEqual({ field: 'teapot' });
  });
});

describe('ValidationError', () => {
  it('has status 400 and correct name', () => {
    const err = new ValidationError('invalid input', { field: 'email' });
    expect(err.statusCode).toBe(400);
    expect(err.name).toBe('ValidationError');
    expect(err.details).toEqual({ field: 'email' });
    expect(err).toBeInstanceOf(AppError);
  });
});

describe('AuthenticationError', () => {
  it('has status 401 and default message', () => {
    const err = new AuthenticationError();
    expect(err.statusCode).toBe(401);
    expect(err.message).toBe('Authentication required');
    expect(err.name).toBe('AuthenticationError');
    expect(err).toBeInstanceOf(AppError);
  });

  it('accepts a custom message', () => {
    const err = new AuthenticationError('Token expired');
    expect(err.message).toBe('Token expired');
  });
});

describe('NotFoundError', () => {
  it('has status 404 and includes resource name', () => {
    const err = new NotFoundError('Signal');
    expect(err.statusCode).toBe(404);
    expect(err.message).toBe('Signal not found');
    expect(err.name).toBe('NotFoundError');
    expect(err).toBeInstanceOf(AppError);
  });
});

describe('RateLimitError', () => {
  it('has status 429 and fixed message', () => {
    const err = new RateLimitError();
    expect(err.statusCode).toBe(429);
    expect(err.message).toBe('Rate limit exceeded');
    expect(err.name).toBe('RateLimitError');
    expect(err).toBeInstanceOf(AppError);
  });
});

describe('ProviderError', () => {
  it('has status 502 and includes provider name', () => {
    const err = new ProviderError('OpenAI', 'rate limited');
    expect(err.statusCode).toBe(502);
    expect(err.message).toBe('OpenAI: rate limited');
    expect(err.name).toBe('ProviderError');
    expect(err).toBeInstanceOf(AppError);
  });
});
