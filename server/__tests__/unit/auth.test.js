import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { initializeDb, _resetForTesting } from '../../db/database.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

let userRepo;

describe('Auth middleware and routes', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'alphadesk-auth-test-'));
    _resetForTesting();
    initializeDb(join(tmpDir, 'test.db'));
    userRepo = await import('../../db/repositories/userRepo.js');
  });

  afterEach(() => {
    _resetForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  // ─── authMiddleware ─────────────────────────────────────────────

  describe('authMiddleware', () => {
    let authMiddleware, signToken, JWT_SECRET;

    beforeEach(async () => {
      const authModule = await import('../../middleware/auth.js');
      authMiddleware = authModule.authMiddleware;
      signToken = authModule.signToken;
      JWT_SECRET = authModule.JWT_SECRET;
    });

    function createMockReqRes(authHeader) {
      const req = {
        headers: { authorization: authHeader },
      };
      const res = {};
      return { req, res };
    }

    it('attaches req.user for a valid token', () => {
      const { token } = signToken({ id: 1, username: 'alice' });
      const { req, res } = createMockReqRes(`Bearer ${token}`);
      let nextCalled = false;
      let nextError = null;

      authMiddleware(req, res, (err) => {
        nextCalled = true;
        nextError = err;
      });

      expect(nextCalled).toBe(true);
      expect(nextError).toBeUndefined();
      expect(req.user).toEqual({ id: 1, username: 'alice' });
    });

    it('returns AuthenticationError when Authorization header is missing', () => {
      const req = { headers: {} };
      const res = {};
      let nextError = null;

      authMiddleware(req, res, (err) => { nextError = err; });

      expect(nextError).not.toBeNull();
      expect(nextError.name).toBe('AuthenticationError');
      expect(nextError.statusCode).toBe(401);
    });

    it('returns AuthenticationError when Authorization header does not start with Bearer', () => {
      const { req, res } = createMockReqRes('Basic abc123');
      let nextError = null;

      authMiddleware(req, res, (err) => { nextError = err; });

      expect(nextError).not.toBeNull();
      expect(nextError.name).toBe('AuthenticationError');
    });

    it('returns AuthenticationError for an expired token', () => {
      const token = jwt.sign({ id: 1, username: 'alice' }, JWT_SECRET, { expiresIn: '-1s' });
      const { req, res } = createMockReqRes(`Bearer ${token}`);
      let nextError = null;

      authMiddleware(req, res, (err) => { nextError = err; });

      expect(nextError).not.toBeNull();
      expect(nextError.name).toBe('AuthenticationError');
      expect(nextError.message).toContain('expired');
    });

    it('returns AuthenticationError for a token signed with wrong secret', () => {
      const token = jwt.sign({ id: 1, username: 'alice' }, 'wrong-secret');
      const { req, res } = createMockReqRes(`Bearer ${token}`);
      let nextError = null;

      authMiddleware(req, res, (err) => { nextError = err; });

      expect(nextError).not.toBeNull();
      expect(nextError.name).toBe('AuthenticationError');
      expect(nextError.message).toContain('Invalid');
    });

    it('returns AuthenticationError for a malformed token', () => {
      const { req, res } = createMockReqRes('Bearer not.a.valid.jwt');
      let nextError = null;

      authMiddleware(req, res, (err) => { nextError = err; });

      expect(nextError).not.toBeNull();
      expect(nextError.name).toBe('AuthenticationError');
    });
  });

  // ─── signToken ──────────────────────────────────────────────────

  describe('signToken', () => {
    let signToken, JWT_SECRET;

    beforeEach(async () => {
      const authModule = await import('../../middleware/auth.js');
      signToken = authModule.signToken;
      JWT_SECRET = authModule.JWT_SECRET;
    });

    it('returns a token and expiresIn', () => {
      const result = signToken({ id: 42, username: 'bob' });
      expect(result.token).toBeTypeOf('string');
      expect(result.expiresIn).toBe('24h');
    });

    it('produces a token that decodes to the correct payload', () => {
      const { token } = signToken({ id: 42, username: 'bob' });
      const decoded = jwt.verify(token, JWT_SECRET);
      expect(decoded.id).toBe(42);
      expect(decoded.username).toBe('bob');
    });
  });

  // ─── Auth routes ────────────────────────────────────────────────

  describe('Auth routes (register & login)', () => {
    let express, app, authRouter;

    beforeEach(async () => {
      express = (await import('express')).default;
      const authRouteModule = await import('../../routes/auth.js');
      authRouter = authRouteModule.default;

      app = express();
      app.use(express.json());
      app.use('/api/auth', authRouter);

      // Simple error handler for tests
      app.use((err, req, res, _next) => {
        res.status(err.statusCode || 500).json({
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        });
      });
    });

    // Helper to make requests
    async function request(method, path, body) {
      const supertest = (await import('supertest')).default;
      if (method === 'post') {
        return supertest(app).post(path).send(body);
      }
      return supertest(app).get(path);
    }

    // ─── POST /api/auth/register ──────────────────────────────

    describe('POST /api/auth/register', () => {
      it('registers a new user and returns 201', async () => {
        const res = await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice@example.com',
          password: 'secret123',
        });

        expect(res.status).toBe(201);
        expect(res.body.user).toBeDefined();
        expect(res.body.user.username).toBe('alice');
        expect(res.body.user.email).toBe('alice@example.com');
        expect(res.body.user.id).toBeTypeOf('number');
        // passwordHash should NOT be in the response
        expect(res.body.user.passwordHash).toBeUndefined();
      });

      it('hashes the password with bcrypt cost factor 10', async () => {
        await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice@example.com',
          password: 'secret123',
        });

        const user = userRepo.findByUsername('alice');
        expect(user.passwordHash).toMatch(/^\$2[aby]\$10\$/);
        const valid = await bcrypt.compare('secret123', user.passwordHash);
        expect(valid).toBe(true);
      });

      it('returns 400 when username is missing', async () => {
        const res = await request('post', '/api/auth/register', {
          email: 'a@b.com',
          password: 'secret123',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Username');
      });

      it('returns 400 when email is missing', async () => {
        const res = await request('post', '/api/auth/register', {
          username: 'alice',
          password: 'secret123',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Email');
      });

      it('returns 400 when password is too short', async () => {
        const res = await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'a@b.com',
          password: '12345',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('6 characters');
      });

      it('returns 400 for duplicate username', async () => {
        await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice@example.com',
          password: 'secret123',
        });
        const res = await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice2@example.com',
          password: 'secret456',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Username already taken');
      });

      it('returns 400 for duplicate email', async () => {
        await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice@example.com',
          password: 'secret123',
        });
        const res = await request('post', '/api/auth/register', {
          username: 'bob',
          email: 'alice@example.com',
          password: 'secret456',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Email already registered');
      });
    });

    // ─── POST /api/auth/login ─────────────────────────────────

    describe('POST /api/auth/login', () => {
      beforeEach(async () => {
        // Register a user first
        await request('post', '/api/auth/register', {
          username: 'alice',
          email: 'alice@example.com',
          password: 'secret123',
        });
      });

      it('returns a JWT token for valid credentials', async () => {
        const res = await request('post', '/api/auth/login', {
          username: 'alice',
          password: 'secret123',
        });

        expect(res.status).toBe(200);
        expect(res.body.token).toBeTypeOf('string');
        expect(res.body.expiresIn).toBe('24h');
      });

      it('returns a token that decodes to the correct user', async () => {
        const res = await request('post', '/api/auth/login', {
          username: 'alice',
          password: 'secret123',
        });

        const { JWT_SECRET } = await import('../../middleware/auth.js');
        const decoded = jwt.verify(res.body.token, JWT_SECRET);
        expect(decoded.username).toBe('alice');
        expect(decoded.id).toBeTypeOf('number');
      });

      it('returns 401 for wrong password', async () => {
        const res = await request('post', '/api/auth/login', {
          username: 'alice',
          password: 'wrongpassword',
        });
        expect(res.status).toBe(401);
        expect(res.body.error).toContain('Invalid');
      });

      it('returns 401 for non-existent user', async () => {
        const res = await request('post', '/api/auth/login', {
          username: 'nonexistent',
          password: 'secret123',
        });
        expect(res.status).toBe(401);
        expect(res.body.error).toContain('Invalid');
      });

      it('returns 400 when username is missing', async () => {
        const res = await request('post', '/api/auth/login', {
          password: 'secret123',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Username');
      });

      it('returns 400 when password is missing', async () => {
        const res = await request('post', '/api/auth/login', {
          username: 'alice',
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toContain('Password');
      });
    });
  });
});
