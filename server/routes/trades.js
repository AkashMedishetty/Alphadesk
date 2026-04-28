// Trades CRUD routes
// Validates: Requirements 7.4, 10.7

import { Router } from 'express';
import * as tradeRepo from '../db/repositories/tradeRepo.js';

const router = Router();

/**
 * GET /api/trades
 * List trades for the authenticated user with pagination and optional status filtering.
 * Query params: page (default 1), pageSize (default 20), status (optional)
 */
router.get('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.max(1, Math.min(100, parseInt(req.query.pageSize, 10) || 20));
    const status = req.query.status || undefined;

    const result = tradeRepo.findByUser(userId, { page, pageSize, status });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/trades
 * Create a new trade for the authenticated user.
 */
router.post('/', (req, res, next) => {
  try {
    const userId = req.user?.id ?? 1;
    const trade = tradeRepo.create({ ...req.body, userId });
    res.status(201).json(trade);
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/trades/:id
 * Update/close a trade (e.g., set exit price, status, P&L).
 */
router.patch('/:id', (req, res, next) => {
  try {
    const trade = tradeRepo.update(req.params.id, req.body);
    res.json(trade);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/trades/:id
 * Delete a trade by ID.
 */
router.delete('/:id', (req, res, next) => {
  try {
    tradeRepo.remove(req.params.id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
