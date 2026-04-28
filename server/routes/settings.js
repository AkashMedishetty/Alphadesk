// Settings CRUD routes
// Validates: Requirements 7.3

import { Router } from 'express';
import * as settingsRepo from '../db/repositories/settingsRepo.js';

const router = Router();

/**
 * GET /api/settings
 * Get all settings for the authenticated user.
 */
router.get('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const settings = settingsRepo.getAllForUser(userId);
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/settings/:key
 * Get a single setting by key for the authenticated user.
 */
router.get('/:key', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const setting = settingsRepo.get(userId, req.params.key);
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/settings/:key
 * Set (upsert) a setting value for the authenticated user.
 * Body: { value: any }
 */
router.put('/:key', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const { value } = req.body;

    if (value === undefined) {
      return res.status(400).json({ error: 'value is required' });
    }

    const setting = settingsRepo.set(userId, req.params.key, value);
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

export default router;
