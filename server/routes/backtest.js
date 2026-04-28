// Backtest routes — run, list, and retrieve backtests
// Validates: Requirements 15.1, 15.4, 15.6

import { Router } from 'express';
import * as backtestRepo from '../db/repositories/backtestRepo.js';

/**
 * Factory function that creates backtest routes.
 * @param {Object} deps
 * @param {import('../services/backtesting.js').BacktestingEngine} deps.backtestingEngine
 * @returns {import('express').Router}
 */
export function createBacktestRoutes(deps) {
  const { backtestingEngine } = deps;
  const router = Router();

  /**
   * POST /api/backtest
   * Run a new backtest.
   * Body: { startDate, endDate, index, promptTemplate, sensitivities? }
   */
  router.post('/', async (req, res, next) => {
    try {
      const userId = req.user?.id ?? 1;
      const { startDate, endDate, index, promptTemplate, sensitivities } = req.body;

      if (!startDate || !endDate || !index || !promptTemplate) {
        return res.status(400).json({
          error: 'startDate, endDate, index, and promptTemplate are required',
        });
      }

      const result = await backtestingEngine.run({
        startDate,
        endDate,
        index,
        promptTemplate,
        sensitivities,
        userId,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/backtest
   * List all backtests for the authenticated user.
   */
  router.get('/', (req, res, next) => {
    try {
      const userId = req.user?.id ?? 1;
      const backtests = backtestRepo.findByUser(userId);
      res.json({ backtests });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/backtest/:id
   * Get a single backtest by ID.
   */
  router.get('/:id', (req, res, next) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) {
        return res.status(400).json({ error: 'Invalid backtest ID' });
      }
      const backtest = backtestRepo.findById(id);
      res.json(backtest);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createBacktestRoutes;
