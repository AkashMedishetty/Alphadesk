// Auth routes — registration and login
// Validates: Requirements 8.1, 8.2, 8.3

import { Router } from 'express';
import bcrypt from 'bcrypt';
import { signToken } from '../middleware/auth.js';
import { ValidationError, AuthenticationError } from '../utils/errors.js';
import * as userRepo from '../db/repositories/userRepo.js';

const router = Router();
const BCRYPT_COST_FACTOR = 10;

/**
 * POST /api/auth/register
 * Body: { username, email, password }
 * Returns: { user: { id, username, email, createdAt, updatedAt } }
 */
router.post('/register', async (req, res, next) => {
  try {
    const { username, email, password } = req.body;

    // Validate required fields
    if (!username || typeof username !== 'string' || !username.trim()) {
      throw new ValidationError('Username is required');
    }
    if (!email || typeof email !== 'string' || !email.trim()) {
      throw new ValidationError('Email is required');
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      throw new ValidationError('Password must be at least 6 characters');
    }

    // Check for existing username or email
    const existingUsername = userRepo.findByUsername(username.trim());
    if (existingUsername) {
      throw new ValidationError('Username already taken');
    }

    const existingEmail = userRepo.findByEmail(email.trim());
    if (existingEmail) {
      throw new ValidationError('Email already registered');
    }

    // Hash password with bcrypt cost factor 10
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST_FACTOR);

    // Create user
    const user = userRepo.create({
      username: username.trim(),
      email: email.trim(),
      passwordHash,
    });

    // Return user without passwordHash
    res.status(201).json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/login
 * Body: { username, password }
 * Returns: { token, expiresIn }
 */
router.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body;

    if (!username || typeof username !== 'string' || !username.trim()) {
      throw new ValidationError('Username is required');
    }
    if (!password || typeof password !== 'string') {
      throw new ValidationError('Password is required');
    }

    // Look up user
    const user = userRepo.findByUsername(username.trim());
    if (!user) {
      throw new AuthenticationError('Invalid username or password');
    }

    // Verify password
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AuthenticationError('Invalid username or password');
    }

    // Sign and return JWT
    const { token, expiresIn } = signToken({ id: user.id, username: user.username });

    res.json({ token, expiresIn });
  } catch (err) {
    next(err);
  }
});

export default router;
