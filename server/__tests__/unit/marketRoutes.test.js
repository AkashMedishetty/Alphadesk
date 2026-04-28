import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createMarketRoutes } from '../../routes/market.js';
import { errorHandler } from '../../middleware/errorHandler.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

/**
 * Build a minimal Express app with market routes and the global error handler.
 */
function createApp(marketDataService, options = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/market', createMarketRoutes(marketDataService, options));
  app.use(errorHandler);
  return app;
}

/** Create a mock MarketDataService with all methods stubbed. */
function createMockService() {
  return {
    getLiveIndices: vi.fn(),
    getOptionsChain: vi.fn(),
    getFiiDiiFlows: vi.fn(),
    isMarketOpen: vi.fn(),
  };
}

describe('Market Routes', () => {
  let mockService;
  let app;

  beforeEach(() => {
    mockService = createMockService();
    app = createApp(mockService);
  });

  // ─── GET /api/market/live ──────────────────────────────

  describe('GET /api/market/live', () => {
    it('returns live index data from MarketDataService', async () => {
      const mockData = {
        data: {
          'NIFTY 50': { price: 23100, change: 0.45, prevClose: 22996, timestamp: '2025-01-15T10:00:00Z' },
          'BANK NIFTY': { price: 48500, change: -0.12, prevClose: 48558, timestamp: '2025-01-15T10:00:00Z' },
        },
        stale: false,
      };
      mockService.getLiveIndices.mockResolvedValue(mockData);

      const res = await request(app).get('/api/market/live');

      expect(res.status).toBe(200);
      expect(res.body.data['NIFTY 50'].price).toBe(23100);
      expect(res.body.stale).toBe(false);
      expect(mockService.getLiveIndices).toHaveBeenCalledOnce();
    });

    it('returns stale data when service returns stale indicator', async () => {
      mockService.getLiveIndices.mockResolvedValue({
        data: { 'NIFTY 50': { price: 0, change: 0, prevClose: 0, timestamp: '' } },
        stale: true,
      });

      const res = await request(app).get('/api/market/live');

      expect(res.status).toBe(200);
      expect(res.body.stale).toBe(true);
    });

    it('returns 500 when service throws an unexpected error', async () => {
      mockService.getLiveIndices.mockRejectedValue(new Error('Unexpected failure'));

      const res = await request(app).get('/api/market/live');

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Internal server error');
    });
  });

  // ─── GET /api/market/options-chain ─────────────────────

  describe('GET /api/market/options-chain', () => {
    it('returns options chain for valid NIFTY request', async () => {
      const mockData = {
        data: {
          strikes: [{ strike: 23000, ceOI: 50000, peOI: 40000 }],
          timestamp: '2025-01-15T10:00:00Z',
        },
        stale: false,
      };
      mockService.getOptionsChain.mockResolvedValue(mockData);

      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'NIFTY', expiry: '2025-01-30' });

      expect(res.status).toBe(200);
      expect(res.body.data.strikes).toHaveLength(1);
      expect(mockService.getOptionsChain).toHaveBeenCalledWith('NIFTY', '2025-01-30');
    });

    it('accepts BANKNIFTY as a valid index', async () => {
      mockService.getOptionsChain.mockResolvedValue({ data: { strikes: [], timestamp: '' }, stale: false });

      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'BANKNIFTY', expiry: '2025-01-30' });

      expect(res.status).toBe(200);
      expect(mockService.getOptionsChain).toHaveBeenCalledWith('BANKNIFTY', '2025-01-30');
    });

    it('normalizes lowercase index to uppercase', async () => {
      mockService.getOptionsChain.mockResolvedValue({ data: { strikes: [], timestamp: '' }, stale: false });

      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'nifty', expiry: '2025-01-30' });

      expect(res.status).toBe(200);
      expect(mockService.getOptionsChain).toHaveBeenCalledWith('NIFTY', '2025-01-30');
    });

    it('returns 400 when index is missing', async () => {
      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ expiry: '2025-01-30' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/index/i);
    });

    it('returns 400 for invalid index value', async () => {
      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'SENSEX', expiry: '2025-01-30' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/NIFTY.*BANKNIFTY/);
      expect(res.body.details.allowed).toEqual(['NIFTY', 'BANKNIFTY']);
    });

    it('returns 400 when expiry is missing', async () => {
      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'NIFTY' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/expiry/i);
    });

    it('returns 400 for invalid expiry format', async () => {
      const res = await request(app)
        .get('/api/market/options-chain')
        .query({ index: 'NIFTY', expiry: '30-01-2025' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/YYYY-MM-DD/);
    });
  });

  // ─── GET /api/market/fii-dii ───────────────────────────

  describe('GET /api/market/fii-dii', () => {
    it('returns FII/DII flow data from MarketDataService', async () => {
      const mockData = {
        data: {
          fii: { cash: 500, fo: 200 },
          dii: { cash: -200, fo: 100 },
          trend: [{ date: '2025-01-15', category: 'FII/FPI', netValue: 500 }],
        },
        stale: false,
      };
      mockService.getFiiDiiFlows.mockResolvedValue(mockData);

      const res = await request(app).get('/api/market/fii-dii');

      expect(res.status).toBe(200);
      expect(res.body.data.fii.cash).toBe(500);
      expect(res.body.data.dii.cash).toBe(-200);
      expect(res.body.stale).toBe(false);
      expect(mockService.getFiiDiiFlows).toHaveBeenCalledOnce();
    });

    it('returns 500 when service throws', async () => {
      mockService.getFiiDiiFlows.mockRejectedValue(new Error('DB error'));

      const res = await request(app).get('/api/market/fii-dii');

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Internal server error');
    });
  });

  // ─── GET /api/market/events ────────────────────────────

  describe('GET /api/market/events', () => {
    it('returns static events when no database is provided', async () => {
      const res = await request(app).get('/api/market/events');

      expect(res.status).toBe(200);
      expect(res.body.events).toBeInstanceOf(Array);
      expect(res.body.events.length).toBeGreaterThan(0);
      // Check static event structure
      const event = res.body.events[0];
      expect(event).toHaveProperty('event_date');
      expect(event).toHaveProperty('event_name');
      expect(event).toHaveProperty('event_type');
    });

    it('returns events from database when available', async () => {
      const dbEvents = [
        { id: 1, event_date: '2025-02-01', event_name: 'Budget Day', event_type: 'global', vix_impact: 'high' },
      ];
      const mockDb = {
        prepare: vi.fn().mockReturnValue({
          all: vi.fn().mockReturnValue(dbEvents),
        }),
      };

      const appWithDb = createApp(mockService, { getDb: () => mockDb });
      const res = await request(appWithDb).get('/api/market/events');

      expect(res.status).toBe(200);
      expect(res.body.events).toHaveLength(1);
      expect(res.body.events[0].event_name).toBe('Budget Day');
    });

    it('falls back to static events when database query returns empty', async () => {
      const mockDb = {
        prepare: vi.fn().mockReturnValue({
          all: vi.fn().mockReturnValue([]),
        }),
      };

      const appWithDb = createApp(mockService, { getDb: () => mockDb });
      const res = await request(appWithDb).get('/api/market/events');

      expect(res.status).toBe(200);
      expect(res.body.events.length).toBeGreaterThan(0);
      // Should be static events
      expect(res.body.events[0].event_name).toMatch(/Expiry|RBI|CPI|Payrolls/i);
    });

    it('falls back to static events when database query throws', async () => {
      const mockDb = {
        prepare: vi.fn().mockImplementation(() => {
          throw new Error('DB error');
        }),
      };

      const appWithDb = createApp(mockService, { getDb: () => mockDb });
      const res = await request(appWithDb).get('/api/market/events');

      expect(res.status).toBe(200);
      expect(res.body.events.length).toBeGreaterThan(0);
    });
  });

  // ─── GET /api/market/news ──────────────────────────────

  describe('GET /api/market/news', () => {
    it('returns placeholder response with pending message', async () => {
      const res = await request(app).get('/api/market/news');

      expect(res.status).toBe(200);
      expect(res.body.news).toEqual([]);
      expect(res.body.message).toMatch(/pending/i);
    });
  });
});
