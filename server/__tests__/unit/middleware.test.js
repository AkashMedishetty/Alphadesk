import { describe, it, expect, vi, beforeEach } from 'vitest';
import { validate } from '../../middleware/validate.js';
import { concurrentRateLimit } from '../../middleware/rateLimit.js';
import { errorHandler } from '../../middleware/errorHandler.js';
import { requestId } from '../../middleware/requestId.js';
import {
  AppError,
  ValidationError,
  AuthenticationError,
  RateLimitError,
} from '../../utils/errors.js';

// ─── Helpers ───────────────────────────────────────────────

/** Create a minimal mock request */
function mockReq(overrides = {}) {
  return {
    body: {},
    headers: {},
    ip: '127.0.0.1',
    ...overrides,
  };
}

/** Create a minimal mock response with chainable methods */
function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    _listeners: {},
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
    set(key, value) {
      res.headers[key] = value;
      return res;
    },
    on(event, fn) {
      res._listeners[event] = fn;
      return res;
    },
    emit(event) {
      if (res._listeners[event]) res._listeners[event]();
    },
  };
  return res;
}

// ═══════════════════════════════════════════════════════════
// validate middleware
// ═══════════════════════════════════════════════════════════

describe('validate middleware', () => {
  it('calls next() when body satisfies schema', () => {
    const mw = validate({ prompt: { type: 'string', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: { prompt: 'hello' } }), mockRes(), next);

    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith(); // no error
  });

  it('returns ValidationError when required field is missing', () => {
    const mw = validate({ prompt: { type: 'string', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: {} }), mockRes(), next);

    expect(next).toHaveBeenCalledOnce();
    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(400);
    expect(err.details).toContain('prompt is required');
  });

  it('returns ValidationError when field has wrong type', () => {
    const mw = validate({ prompt: { type: 'string', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: { prompt: 42 } }), mockRes(), next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.details).toContain('prompt must be of type string');
  });

  it('allows optional fields to be absent', () => {
    const mw = validate({
      prompt: { type: 'string', required: true },
      model: { type: 'string' },
    });
    const next = vi.fn();
    mw(mockReq({ body: { prompt: 'hello' } }), mockRes(), next);

    expect(next).toHaveBeenCalledWith(); // no error
  });

  it('validates multiple fields and collects all errors', () => {
    const mw = validate({
      prompt: { type: 'string', required: true },
      count: { type: 'number', required: true },
    });
    const next = vi.fn();
    mw(mockReq({ body: {} }), mockRes(), next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.details).toHaveLength(2);
  });

  it('rejects non-object body', () => {
    const mw = validate({ prompt: { type: 'string', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: null }), mockRes(), next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Request body must be a JSON object');
  });

  it('rejects array body', () => {
    const mw = validate({ prompt: { type: 'string', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: ['hello'] }), mockRes(), next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
  });

  it('validates array type correctly', () => {
    const mw = validate({ items: { type: 'array', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: { items: [1, 2, 3] } }), mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects non-array when array type expected', () => {
    const mw = validate({ items: { type: 'array', required: true } });
    const next = vi.fn();
    mw(mockReq({ body: { items: 'not-array' } }), mockRes(), next);

    const err = next.mock.calls[0][0];
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.details).toContain('items must be of type array');
  });
});

// ═══════════════════════════════════════════════════════════
// concurrentRateLimit middleware
// ═══════════════════════════════════════════════════════════

describe('concurrentRateLimit middleware', () => {
  it('allows requests under the limit', () => {
    const mw = concurrentRateLimit({ maxConcurrent: 2 });
    const next = vi.fn();
    const res = mockRes();

    mw(mockReq({ user: { id: 1 } }), res, next);
    expect(next).toHaveBeenCalledWith();
  });

  it('rejects requests exceeding the limit with RateLimitError', () => {
    const mw = concurrentRateLimit({ maxConcurrent: 1 });
    const responses = [];

    // First request — allowed
    const res1 = mockRes();
    const next1 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res1, next1);
    expect(next1).toHaveBeenCalledWith();
    responses.push(res1);

    // Second request — should be rejected
    const res2 = mockRes();
    const next2 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res2, next2);

    const err = next2.mock.calls[0][0];
    expect(err).toBeInstanceOf(RateLimitError);
    expect(res2.headers['Retry-After']).toBe('30');
  });

  it('releases slot when response finishes', () => {
    const mw = concurrentRateLimit({ maxConcurrent: 1 });

    // First request
    const res1 = mockRes();
    const next1 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res1, next1);
    expect(next1).toHaveBeenCalledWith();

    // Simulate response finish
    res1.emit('finish');

    // Second request — should now be allowed
    const res2 = mockRes();
    const next2 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res2, next2);
    expect(next2).toHaveBeenCalledWith();
  });

  it('tracks users independently', () => {
    const mw = concurrentRateLimit({ maxConcurrent: 1 });

    // User 1 — allowed
    const res1 = mockRes();
    const next1 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res1, next1);
    expect(next1).toHaveBeenCalledWith();

    // User 2 — also allowed (different user)
    const res2 = mockRes();
    const next2 = vi.fn();
    mw(mockReq({ user: { id: 2 } }), res2, next2);
    expect(next2).toHaveBeenCalledWith();
  });

  it('falls back to IP when user is not authenticated', () => {
    const mw = concurrentRateLimit({ maxConcurrent: 1 });

    const res1 = mockRes();
    const next1 = vi.fn();
    mw(mockReq({ ip: '10.0.0.1' }), res1, next1);
    expect(next1).toHaveBeenCalledWith();

    // Same IP — rejected
    const res2 = mockRes();
    const next2 = vi.fn();
    mw(mockReq({ ip: '10.0.0.1' }), res2, next2);
    const err = next2.mock.calls[0][0];
    expect(err).toBeInstanceOf(RateLimitError);
  });

  it('defaults to maxConcurrent of 5', () => {
    const mw = concurrentRateLimit();
    const responses = [];

    // 5 requests should all pass
    for (let i = 0; i < 5; i++) {
      const res = mockRes();
      const next = vi.fn();
      mw(mockReq({ user: { id: 1 } }), res, next);
      expect(next).toHaveBeenCalledWith();
      responses.push(res);
    }

    // 6th should be rejected
    const res6 = mockRes();
    const next6 = vi.fn();
    mw(mockReq({ user: { id: 1 } }), res6, next6);
    const err = next6.mock.calls[0][0];
    expect(err).toBeInstanceOf(RateLimitError);
  });
});

// ═══════════════════════════════════════════════════════════
// errorHandler middleware
// ═══════════════════════════════════════════════════════════

describe('errorHandler middleware', () => {
  it('returns statusCode and message for operational errors', () => {
    const res = mockRes();
    const req = mockReq({ id: 'req-123' });

    errorHandler(new ValidationError('bad input', ['field missing']), req, res, vi.fn());

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error: 'bad input',
      details: ['field missing'],
    });
  });

  it('returns 401 for AuthenticationError', () => {
    const res = mockRes();
    errorHandler(new AuthenticationError('Token expired'), mockReq(), res, vi.fn());

    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe('Token expired');
  });

  it('returns 429 for RateLimitError', () => {
    const res = mockRes();
    errorHandler(new RateLimitError(), mockReq(), res, vi.fn());

    expect(res.statusCode).toBe(429);
    expect(res.body.error).toBe('Rate limit exceeded');
  });

  it('returns generic 500 for non-operational errors', () => {
    const res = mockRes();
    const err = new Error('something unexpected');

    errorHandler(err, mockReq(), res, vi.fn());

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error' });
  });

  it('does not leak stack traces for non-operational errors', () => {
    const res = mockRes();
    const err = new Error('db connection failed');
    err.stack = 'Error: db connection failed\n    at Object.<anonymous> ...';

    errorHandler(err, mockReq(), res, vi.fn());

    expect(res.body.error).toBe('Internal server error');
    expect(res.body.stack).toBeUndefined();
    expect(res.body.details).toBeUndefined();
  });

  it('omits details when operational error has no details', () => {
    const res = mockRes();
    errorHandler(new AppError('oops', 400), mockReq(), res, vi.fn());

    expect(res.body).toEqual({ error: 'oops' });
    expect(res.body).not.toHaveProperty('details');
  });

  it('uses req.id for request tracing when available', () => {
    const res = mockRes();
    const req = mockReq({ id: 'trace-abc' });

    // The handler should not throw when req.id is present
    errorHandler(new AppError('test', 400), req, res, vi.fn());
    expect(res.statusCode).toBe(400);
  });

  it('falls back to x-request-id header', () => {
    const res = mockRes();
    const req = mockReq({ headers: { 'x-request-id': 'header-id-123' } });

    errorHandler(new AppError('test', 400), req, res, vi.fn());
    expect(res.statusCode).toBe(400);
  });

  it('generates a request ID when none is available', () => {
    const res = mockRes();
    const req = mockReq();

    // Should not throw
    errorHandler(new AppError('test', 400), req, res, vi.fn());
    expect(res.statusCode).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════
// requestId middleware
// ═══════════════════════════════════════════════════════════

describe('requestId middleware', () => {
  it('generates a UUID when no x-request-id header is present', () => {
    const req = mockReq();
    const res = mockRes();
    const next = vi.fn();

    requestId(req, res, next);

    expect(req.id).toBeDefined();
    expect(typeof req.id).toBe('string');
    expect(req.id.length).toBeGreaterThan(0);
    expect(res.headers['x-request-id']).toBe(req.id);
    expect(next).toHaveBeenCalledOnce();
  });

  it('reuses the incoming x-request-id header', () => {
    const req = mockReq({ headers: { 'x-request-id': 'my-custom-id' } });
    const res = mockRes();
    const next = vi.fn();

    requestId(req, res, next);

    expect(req.id).toBe('my-custom-id');
    expect(res.headers['x-request-id']).toBe('my-custom-id');
  });

  it('sets the response header for traceability', () => {
    const req = mockReq();
    const res = mockRes();
    requestId(req, res, vi.fn());

    expect(res.headers['x-request-id']).toBe(req.id);
  });
});
