import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MarketDataService } from '../../services/marketData.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// ─── Helpers ─────────────────────────────────────────────────

/** Build a minimal mock Response. */
function mockResponse(body, { ok = true, status = 200, cookies = [] } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    headers: {
      getSetCookie: () => cookies,
    },
  };
}

/** Sample NSE allIndices payload. */
function sampleAllIndices() {
  return {
    data: [
      { index: 'NIFTY 50', last: 23100, percentChange: 0.45, previousClose: 22996 },
      { index: 'NIFTY BANK', last: 48500, percentChange: -0.12, previousClose: 48558 },
      { index: 'INDIA VIX', last: 14.2, percentChange: -2.1, previousClose: 14.5 },
    ],
  };
}

/** Sample NSE option-chain-indices payload. */
function sampleOptionsChain() {
  return {
    records: {
      data: [
        {
          strikePrice: 23000,
          expiryDate: '2025-01-30',
          CE: { openInterest: 50000, totalTradedVolume: 12000, impliedVolatility: 15.2, lastPrice: 180 },
          PE: { openInterest: 40000, totalTradedVolume: 8000, impliedVolatility: 16.1, lastPrice: 90 },
        },
        {
          strikePrice: 23100,
          expiryDate: '2025-01-30',
          CE: { openInterest: 60000, totalTradedVolume: 15000, impliedVolatility: 14.8, lastPrice: 120 },
          PE: { openInterest: 55000, totalTradedVolume: 10000, impliedVolatility: 17.3, lastPrice: 140 },
        },
        {
          strikePrice: 23200,
          expiryDate: '2025-02-06',
          CE: { openInterest: 30000, totalTradedVolume: 5000, impliedVolatility: 16.0, lastPrice: 80 },
          PE: { openInterest: 25000, totalTradedVolume: 4000, impliedVolatility: 18.0, lastPrice: 200 },
        },
      ],
    },
  };
}

/** Sample NSE FII/DII activity payload. */
function sampleFiiDii() {
  return [
    { category: 'FII/FPI', buyValue: '5000', sellValue: '4500', netValue: '500', date: '2025-01-15' },
    { category: 'DII', buyValue: '3000', sellValue: '3200', netValue: '-200', date: '2025-01-15' },
  ];
}

// ─── Tests ───────────────────────────────────────────────────

describe('MarketDataService', () => {
  let service;
  let fetchMock;
  let isMarketOpenMock;

  beforeEach(() => {
    fetchMock = vi.fn();
    isMarketOpenMock = vi.fn().mockReturnValue(true);

    service = new MarketDataService({
      cacheTtlMs: 60_000,
      fetchFn: fetchMock,
      isMarketOpenFn: isMarketOpenMock,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── isMarketOpen ────────────────────────────────────────

  describe('isMarketOpen()', () => {
    it('delegates to the injected isMarketOpenFn', () => {
      isMarketOpenMock.mockReturnValue(true);
      expect(service.isMarketOpen()).toBe(true);

      isMarketOpenMock.mockReturnValue(false);
      expect(service.isMarketOpen()).toBe(false);
    });
  });

  // ─── getLiveIndices ──────────────────────────────────────

  describe('getLiveIndices()', () => {
    it('fetches and parses index data during market hours', async () => {
      // First call: cookie fetch
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: ['nsit=abc123; path=/'] }));
      // Second call: allIndices
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      // Third call: equity-stockIndices
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();

      expect(result.stale).toBe(false);
      expect(result.data['NIFTY 50'].price).toBe(23100);
      expect(result.data['NIFTY 50'].change).toBe(0.45);
      expect(result.data['NIFTY 50'].prevClose).toBe(22996);
      expect(result.data['BANK NIFTY'].price).toBe(48500);
      expect(result.data['INDIA VIX'].price).toBe(14.2);
    });

    it('returns all six indices in the response', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();
      const keys = Object.keys(result.data);

      expect(keys).toContain('NIFTY 50');
      expect(keys).toContain('BANK NIFTY');
      expect(keys).toContain('SENSEX');
      expect(keys).toContain('INDIA VIX');
      expect(keys).toContain('CRUDE OIL');
      expect(keys).toContain('USD/INR');
    });

    it('each index entry has price, change, prevClose, timestamp', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();

      for (const [, value] of Object.entries(result.data)) {
        expect(value).toHaveProperty('price');
        expect(value).toHaveProperty('change');
        expect(value).toHaveProperty('prevClose');
        expect(value).toHaveProperty('timestamp');
        expect(typeof value.price).toBe('number');
        expect(typeof value.timestamp).toBe('string');
      }
    });
  });

  // ─── Caching behavior ───────────────────────────────────

  describe('caching', () => {
    it('returns cached data within TTL without making a second fetch', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const first = await service.getLiveIndices();
      expect(first.stale).toBe(false);

      // Second call should use cache — no additional fetch calls
      const second = await service.getLiveIndices();
      expect(second.stale).toBe(false);
      expect(second.data['NIFTY 50'].price).toBe(first.data['NIFTY 50'].price);

      // Only 3 fetch calls total (cookie + 2 data), not 6
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('fetches fresh data after cache TTL expires', async () => {
      // Use a very short TTL for this test
      const shortService = new MarketDataService({
        cacheTtlMs: 50,
        fetchFn: fetchMock,
        isMarketOpenFn: isMarketOpenMock,
      });

      // First round: cookie + 2 data fetches
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: ['nsit=abc; path=/'] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const first = await shortService.getLiveIndices();
      expect(first.stale).toBe(false);
      const callsAfterFirst = fetchMock.mock.calls.length;

      // Wait for data cache TTL to expire
      await new Promise((r) => setTimeout(r, 60));

      // Second round: cookies still valid (5 min TTL), only 2 data fetches needed
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await shortService.getLiveIndices();
      expect(result.stale).toBe(false);

      // Should have made additional fetch calls beyond the first round
      expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
    });
  });

  // ─── Staleness indicator ─────────────────────────────────

  describe('staleness indicator', () => {
    it('returns stale: true when fetch fails and cached data exists', async () => {
      // First successful fetch
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      await service.getLiveIndices();

      // Expire the cache by creating a new service with short TTL but same cache
      // Instead, let's use clearCache and re-populate, then fail
      // Simpler: create a service with very short TTL
      const shortService = new MarketDataService({
        cacheTtlMs: 10,
        fetchFn: fetchMock,
        isMarketOpenFn: isMarketOpenMock,
      });

      // Populate cache
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));
      await shortService.getLiveIndices();

      // Wait for TTL to expire
      await new Promise((r) => setTimeout(r, 20));

      // Now fail the fetch
      fetchMock.mockRejectedValueOnce(new Error('Network error'));
      fetchMock.mockRejectedValueOnce(new Error('Network error'));

      const result = await shortService.getLiveIndices();
      expect(result.stale).toBe(true);
      expect(result.data['NIFTY 50'].price).toBe(23100); // still has cached data
    });

    it('returns stale: true with default data when fetch fails and no cache', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockRejectedValueOnce(new Error('Network error'));
      fetchMock.mockRejectedValueOnce(new Error('Network error'));

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(true);
      expect(result.data['NIFTY 50'].price).toBe(0);
    });
  });

  // ─── Outside market hours ────────────────────────────────

  describe('outside market hours', () => {
    it('serves last cached data when market is closed', async () => {
      // First: market is open, fetch data
      isMarketOpenMock.mockReturnValue(true);
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      await service.getLiveIndices();

      // Now market closes
      isMarketOpenMock.mockReturnValue(false);

      const result = await service.getLiveIndices();
      expect(result.data['NIFTY 50'].price).toBe(23100);
      // No additional fetch calls
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('returns default data with stale: true when market is closed and no cache', async () => {
      isMarketOpenMock.mockReturnValue(false);

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(true);
      expect(result.data['NIFTY 50'].price).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not fetch options chain outside market hours', async () => {
      isMarketOpenMock.mockReturnValue(false);

      const result = await service.getOptionsChain('NIFTY', '2025-01-30');
      expect(result.stale).toBe(true);
      expect(result.data.strikes).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not fetch FII/DII outside market hours', async () => {
      isMarketOpenMock.mockReturnValue(false);

      const result = await service.getFiiDiiFlows();
      expect(result.stale).toBe(true);
      expect(result.data.fii.cash).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // ─── getOptionsChain ─────────────────────────────────────

  describe('getOptionsChain()', () => {
    it('fetches and parses options chain data', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleOptionsChain()));

      const result = await service.getOptionsChain('NIFTY', '2025-01-30');

      expect(result.stale).toBe(false);
      expect(result.data.strikes).toHaveLength(2); // only 2 match the expiry
      expect(result.data.strikes[0].strike).toBe(23000);
      expect(result.data.strikes[0].ceOI).toBe(50000);
      expect(result.data.strikes[0].peOI).toBe(40000);
      expect(result.data.strikes[0].ceIV).toBe(15.2);
      expect(result.data.strikes[0].ceLTP).toBe(180);
      expect(result.data.strikes[1].strike).toBe(23100);
    });

    it('uses BANKNIFTY symbol for BANKNIFTY index', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse({ records: { data: [] } }));

      await service.getOptionsChain('BANKNIFTY', '2025-01-30');

      // Check the URL used in the second fetch call
      const url = fetchMock.mock.calls[1][0];
      expect(url).toContain('symbol=BANKNIFTY');
    });

    it('caches options chain data', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleOptionsChain()));

      await service.getOptionsChain('NIFTY', '2025-01-30');
      const second = await service.getOptionsChain('NIFTY', '2025-01-30');

      expect(second.stale).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2); // cookie + 1 data fetch
    });

    it('returns stale data on fetch failure', async () => {
      // First: populate cache
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleOptionsChain()));
      await service.getOptionsChain('NIFTY', '2025-01-30');

      // Expire cache
      const shortService = new MarketDataService({
        cacheTtlMs: 10,
        fetchFn: fetchMock,
        isMarketOpenFn: isMarketOpenMock,
      });

      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleOptionsChain()));
      await shortService.getOptionsChain('NIFTY', '2025-01-30');

      await new Promise((r) => setTimeout(r, 20));

      fetchMock.mockRejectedValueOnce(new Error('fail'));

      const result = await shortService.getOptionsChain('NIFTY', '2025-01-30');
      expect(result.stale).toBe(true);
      expect(result.data.strikes.length).toBeGreaterThan(0);
    });
  });

  // ─── getFiiDiiFlows ──────────────────────────────────────

  describe('getFiiDiiFlows()', () => {
    it('fetches and parses FII/DII flow data', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleFiiDii()));

      const result = await service.getFiiDiiFlows();

      expect(result.stale).toBe(false);
      expect(result.data.fii.cash).toBe(500);
      expect(result.data.dii.cash).toBe(-200);
      expect(result.data.trend).toHaveLength(2);
    });

    it('caches FII/DII data', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleFiiDii()));

      await service.getFiiDiiFlows();
      const second = await service.getFiiDiiFlows();

      expect(second.stale).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns default data on fetch failure with no cache', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockRejectedValueOnce(new Error('fail'));

      const result = await service.getFiiDiiFlows();
      expect(result.stale).toBe(true);
      expect(result.data.fii.cash).toBe(0);
      expect(result.data.dii.cash).toBe(0);
      expect(result.data.trend).toEqual([]);
    });
  });

  // ─── Cookie management ───────────────────────────────────

  describe('cookie management', () => {
    it('fetches cookies before first API call', async () => {
      fetchMock.mockResolvedValueOnce(
        mockResponse(null, { cookies: ['nsit=abc; path=/', 'nseappid=xyz; path=/'] })
      );
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      await service.getLiveIndices();

      // First call should be to NSE homepage for cookies
      expect(fetchMock.mock.calls[0][0]).toBe('https://www.nseindia.com');

      // Subsequent API calls should include cookies
      const apiHeaders = fetchMock.mock.calls[1][1].headers;
      expect(apiHeaders.Cookie).toBe('nsit=abc; nseappid=xyz');
    });

    it('reuses cookies within the cookie TTL', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: ['nsit=abc; path=/'] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      await service.getLiveIndices();
      const callsAfterIndices = fetchMock.mock.calls.length; // 3

      // Call a different endpoint — cookies should be reused (no new cookie fetch)
      fetchMock.mockResolvedValueOnce(mockResponse(sampleFiiDii()));
      await service.getFiiDiiFlows();

      // Only 1 additional call (the FII/DII data fetch), no cookie re-fetch
      expect(fetchMock).toHaveBeenCalledTimes(callsAfterIndices + 1);
    });
  });

  // ─── clearCache ──────────────────────────────────────────

  describe('clearCache()', () => {
    it('clears all cached data and cookies', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      await service.getLiveIndices();
      service.clearCache();

      // Next call should fetch fresh data (including cookies)
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleAllIndices()));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(6); // 3 + 3
    });
  });

  // ─── Edge cases ──────────────────────────────────────────

  describe('edge cases', () => {
    it('handles empty allIndices response gracefully', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse({ data: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(false);
      expect(result.data['NIFTY 50'].price).toBe(0);
    });

    it('handles null allIndices response gracefully', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(null));
      fetchMock.mockResolvedValueOnce(mockResponse({}));

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(false);
      expect(result.data['NIFTY 50'].price).toBe(0);
    });

    it('handles options chain with no matching expiry', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(sampleOptionsChain()));

      const result = await service.getOptionsChain('NIFTY', '2099-12-31');
      expect(result.data.strikes).toHaveLength(0);
    });

    it('handles options chain with missing CE/PE data', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(
        mockResponse({
          records: {
            data: [
              { strikePrice: 23000, expiryDate: '2025-01-30' },
            ],
          },
        })
      );

      const result = await service.getOptionsChain('NIFTY', '2025-01-30');
      expect(result.data.strikes).toHaveLength(1);
      expect(result.data.strikes[0].ceOI).toBe(0);
      expect(result.data.strikes[0].peOI).toBe(0);
    });

    it('handles HTTP error responses', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { cookies: [] }));
      fetchMock.mockResolvedValueOnce(mockResponse(null, { ok: false, status: 403 }));
      fetchMock.mockResolvedValueOnce(mockResponse(null, { ok: false, status: 403 }));

      const result = await service.getLiveIndices();
      expect(result.stale).toBe(true);
    });
  });
});
