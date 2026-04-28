// Signals CRUD routes
// Validates: Requirements 7.3, 10.7

import { Router } from 'express';
import * as signalRepo from '../db/repositories/signalRepo.js';

const router = Router();

/**
 * GET /api/signals
 * List signals for the authenticated user with pagination and optional status filtering.
 * Query params: page (default 1), pageSize (default 20), status (optional)
 */
router.get('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.max(1, Math.min(100, parseInt(req.query.pageSize, 10) || 20));
    const status = req.query.status || undefined;

    const result = signalRepo.findByUser(userId, { page, pageSize, status });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/signals
 * Create a new signal for the authenticated user.
 */
router.post('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const signal = signalRepo.create({ ...req.body, userId });
    res.status(201).json(signal);
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/signals/:id
 * Update a signal (e.g., status, pnl, risk verdict).
 */
router.patch('/:id', (req, res, next) => {
  try {
    const signal = signalRepo.update(req.params.id, req.body);
    res.json(signal);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/signals/:id
 * Delete a signal by ID.
 */
router.delete('/:id', (req, res, next) => {
  try {
    signalRepo.remove(req.params.id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
