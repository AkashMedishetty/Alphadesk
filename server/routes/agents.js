// Agent performance API routes
// Validates: Requirements 4.4, 5.4, 5.7

import { Router } from 'express';
import logger from '../utils/logger.js';

/**
 * Factory function that creates the /api/agents routes.
 * @param {Object} deps
 * @param {Object} deps.agentPerformanceTracker
 * @param {Object} deps.agentMetricsRepo
 * @param {Object} deps.agentPerformanceRepo
 * @param {Object} deps.challengeRoundRepo
 * @returns {import('express').Router}
 */
export function createAgentRoutes(deps) {
  const { agentPerformanceTracker, agentMetricsRepo, agentPerformanceRepo, challengeRoundRepo } = deps;
  const router = Router();

  /**
   * GET /api/agents/performance — all agent metrics
   */
  router.get('/performance', (req, res, next) => {
    try {
      const timeWindow = req.query.window || 'all';
      const metrics = agentMetricsRepo.getLeaderboard(timeWindow);
      res.json({ metrics, timeWindow });
    } catch (err) {
      if (err.name === 'NotFoundError') {
        return res.json({ metrics: [], timeWindow: req.query.window || 'all' });
      }
      next(err);
    }
  });

  /**
   * GET /api/agents/leaderboard — ranked agent list with scores and weights
   */
  router.get('/leaderboard', async (req, res, next) => {
    try {
      const leaderboard = await agentPerformanceTracker.getLeaderboard();
      // Add rank
      const ranked = leaderboard.map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
      }));
      res.json({ leaderboard: ranked });
    } catch (err) {
      logger.warn({ message: 'Leaderboard fetch failed', error: err.message });
      res.json({ leaderboard: [] });
    }
  });

  /**
   * GET /api/agents/:id/detail — per-agent detail with history
   */
  router.get('/:id/detail', (req, res, next) => {
    try {
      const agentId = req.params.id;

      // Get metrics for all time windows
      const metrics = {};
      for (const window of ['7d', '30d', 'all']) {
        try {
          metrics[window] = agentMetricsRepo.getMetrics(agentId, window);
        } catch {
          metrics[window] = null;
        }
      }

      // Get recent performance records
      const history = agentPerformanceRepo.findByAgent(agentId, { limit: 20 });

      // Get recent challenge rounds
      let challengeRounds = [];
      try {
        challengeRounds = challengeRoundRepo.findRecent(10);
      } catch {
        // No challenge rounds yet
      }

      res.json({
        agentId,
        metrics,
        history,
        challengeRounds,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createAgentRoutes;
