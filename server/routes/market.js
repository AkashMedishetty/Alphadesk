// Market data API routes
// Validates: Requirements 10.4, 10.5, 10.6, 18.1, 18.2

import { Router } from 'express';
import { ValidationError } from '../utils/errors.js';
import logger from '../utils/logger.js';

const VALID_INDICES = ['NIFTY', 'BANKNIFTY'];

/**
 * Static fallback events returned when the market_events table is empty.
 * These represent commonly known upcoming market events.
 */
const STATIC_EVENTS = [
  { event_date: '2025-01-30', event_name: 'NIFTY Weekly Expiry', event_type: 'expiry', vix_impact: 'moderate' },
  { event_date: '2025-01-29', event_name: 'BANKNIFTY Weekly Expiry', event_type: 'expiry', vix_impact: 'moderate' },
  { event_date: '2025-01-31', event_name: 'SENSEX Weekly Expiry', event_type: 'expiry', vix_impact: 'moderate' },
  { event_date: '2025-02-07', event_name: 'RBI Monetary Policy Decision', event_type: 'rbi', vix_impact: 'high' },
  { event_date: '2025-02-07', event_name: 'US Non-Farm Payrolls', event_type: 'global', vix_impact: 'high' },
  { event_date: '2025-02-12', event_name: 'US CPI Data Release', event_type: 'global', vix_impact: 'high' },
];

/**
 * Factory function that creates market data routes.
 * @param {import('../services/marketData.js').MarketDataService} marketDataService
 * @param {Object} [options]
 * @param {Function} [options.getDb] - Function returning the database connection (for events endpoint)
 * @returns {import('express').Router}
 */
export function createMarketRoutes(marketDataService, options = {}) {
  const router = Router();

  /**
   * GET /api/market/live
   * Returns live index prices from MarketDataService.getLiveIndices()
   */
  router.get('/live', async (req, res, next) => {
    try {
      const result = await marketDataService.getLiveIndices();
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/market/options-chain?index=NIFTY&expiry=2025-01-30
   * Returns options chain from MarketDataService.getOptionsChain()
   */
  router.get('/options-chain', async (req, res, next) => {
    try {
      const { index, expiry } = req.query;

      if (!index || typeof index !== 'string') {
        throw new ValidationError('index query parameter is required', {
          field: 'index',
          allowed: VALID_INDICES,
        });
      }

      const upperIndex = index.toUpperCase();
      if (!VALID_INDICES.includes(upperIndex)) {
        throw new ValidationError(`index must be one of: ${VALID_INDICES.join(', ')}`, {
          field: 'index',
          provided: index,
          allowed: VALID_INDICES,
        });
      }

      if (!expiry || typeof expiry !== 'string') {
        throw new ValidationError('expiry query parameter is required (YYYY-MM-DD)', {
          field: 'expiry',
        });
      }

      // Basic date format validation
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
        throw new ValidationError('expiry must be in YYYY-MM-DD format', {
          field: 'expiry',
          provided: expiry,
        });
      }

      const result = await marketDataService.getOptionsChain(upperIndex, expiry);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/market/fii-dii
   * Returns FII/DII flow data from MarketDataService.getFiiDiiFlows()
   */
  router.get('/fii-dii', async (req, res, next) => {
    try {
      const result = await marketDataService.getFiiDiiFlows();
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/market/events
   * Returns upcoming market events from the market_events table.
   * Falls back to a static list if the table is empty.
   */
  router.get('/events', (req, res, next) => {
    try {
      let events = [];

      if (options.getDb) {
        try {
          const db = options.getDb();
          events = db
            .prepare('SELECT id, event_date, event_name, event_type, vix_impact FROM market_events ORDER BY event_date ASC')
            .all();
        } catch (err) {
          logger.warn({ message: 'Failed to query market_events table', error: err.message });
        }
      }

      if (events.length === 0) {
        events = STATIC_EVENTS;
      }

      res.json({ events });
    } catch (err) {
      next(err);
    }
  });

  /**
   * GET /api/market/news
   * Returns recent market news headlines.
   * Placeholder response until news integration is implemented.
   */
  router.get('/news', (req, res) => {
    res.json({
      news: [],
      message: 'News integration is pending. This endpoint will return live market news headlines once a news provider is configured.',
    });
  });

  return router;
}

export default createMarketRoutes;
