import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PriceSeriesStore, SYMBOLS, RETENTION_DAYS, PERSIST_INTERVAL_TICKS } from '../../services/priceSeriesStore.js';

/** Create a mock MarketDataService. */
function createMockMarketData(prices = { 'NIFTY 50': 22000, 'BANK NIFTY': 48000 }) {
  return {
    getLiveIndices: vi.fn().mockResolvedValue({
      data: Object.fromEntries(
        Object.entries(prices).map(([key, price]) => [
          key,
          { price, change: 0.5, prevClose: price - 50, timestamp: new Date().toISOString() },
        ])
      ),
    }),
  };
}

/** Create a mock repo. */
function createMockRepo() {
  return {
    insertBatch: vi.fn().mockReturnValue(0),
    getCandles: vi.fn().mockReturnValue([]),
    pruneOld: vi.fn().mockReturnValue(0),
  };
}

/** Create a mock scheduler. */
function createMockScheduler() {
  return {
    register: vi.fn(),
  };
}

describe('PriceSeriesStore', () => {
  let store;
  let mockMarketData;
  let mockRepo;
  let mockScheduler;

  beforeEach(() => {
    mockMarketData = createMockMarketData();
    mockRepo = createMockRepo();
    mockScheduler = createMockScheduler();

    store = new PriceSeriesStore({
      marketDataService: mockMarketData,
      scheduler: mockScheduler,
      repo: mockRepo,
      isMarketHoursFn: () => true,
    });
  });

  describe('init', () => {
    it('should load from DB and register with scheduler', async () => {
      await store.init();

      expect(mockRepo.getCandles).toHaveBeenCalled();
      expect(mockScheduler.register).toHaveBeenCalledWith(
        'priceSeriesCollect',
        expect.any(Function),
        60_000,
        { runDuringMarketHoursOnly: true }
      );
    });

    it('should work without a scheduler', async () => {
      const storeNoScheduler = new PriceSeriesStore({
        marketDataService: mockMarketData,
        repo: mockRepo,
      });
      await storeNoScheduler.init();
      expect(mockRepo.getCandles).toHaveBeenCalled();
    });
  });

  describe('collectTick', () => {
    beforeEach(async () => {
      await store.init();
    });

    it('should create 1m candles for both NIFTY and BANKNIFTY', async () => {
      await store.collectTick();

      const niftyCandles = store.getCandles('NIFTY', '1m');
      const bankCandles = store.getCandles('BANKNIFTY', '1m');

      expect(niftyCandles.length).toBe(1);
      expect(bankCandles.length).toBe(1);
      expect(niftyCandles[0].open).toBe(22000);
      expect(niftyCandles[0].high).toBe(22000);
      expect(niftyCandles[0].low).toBe(22000);
      expect(niftyCandles[0].close).toBe(22000);
      expect(niftyCandles[0].volume).toBe(0);
      expect(bankCandles[0].close).toBe(48000);
    });

    it('should accumulate candles over multiple ticks', async () => {
      // Simulate 3 ticks with different prices
      mockMarketData.getLiveIndices
        .mockResolvedValueOnce({
          data: {
            'NIFTY 50': { price: 22000, change: 0, prevClose: 21950, timestamp: '2024-01-01T09:15:00Z' },
            'BANK NIFTY': { price: 48000, change: 0, prevClose: 47950, timestamp: '2024-01-01T09:15:00Z' },
          },
        })
        .mockResolvedValueOnce({
          data: {
            'NIFTY 50': { price: 22050, change: 0, prevClose: 21950, timestamp: '2024-01-01T09:16:00Z' },
            'BANK NIFTY': { price: 48100, change: 0, prevClose: 47950, timestamp: '2024-01-01T09:16:00Z' },
          },
        })
        .mockResolvedValueOnce({
          data: {
            'NIFTY 50': { price: 22030, change: 0, prevClose: 21950, timestamp: '2024-01-01T09:17:00Z' },
            'BANK NIFTY': { price: 48050, change: 0, prevClose: 47950, timestamp: '2024-01-01T09:17:00Z' },
          },
        });

      await store.collectTick();
      await store.collectTick();
      await store.collectTick();

      const candles = store.getCandles('NIFTY', '1m');
      expect(candles.length).toBe(3);
    });

    it('should persist to DB every 5 ticks', async () => {
      for (let i = 0; i < PERSIST_INTERVAL_TICKS; i++) {
        await store.collectTick();
      }

      expect(mockRepo.insertBatch).toHaveBeenCalled();
    });

    it('should not persist before 5 ticks', async () => {
      for (let i = 0; i < PERSIST_INTERVAL_TICKS - 1; i++) {
        await store.collectTick();
      }

      expect(mockRepo.insertBatch).not.toHaveBeenCalled();
    });

    it('should handle missing data with interpolation', async () => {
      // First tick with valid data
      await store.collectTick();

      // Second tick with missing data (price = 0)
      mockMarketData.getLiveIndices.mockResolvedValueOnce({
        data: {
          'NIFTY 50': { price: 0, change: 0, prevClose: 0, timestamp: new Date().toISOString() },
          'BANK NIFTY': { price: 0, change: 0, prevClose: 0, timestamp: new Date().toISOString() },
        },
      });

      await store.collectTick();

      const candles = store.getCandles('NIFTY', '1m');
      expect(candles.length).toBe(2);
      // Interpolated candle uses last known price
      expect(candles[1].open).toBe(22000);
      expect(candles[1].close).toBe(22000);
      expect(candles[1].volume).toBe(0);
    });

    it('should handle null data gracefully', async () => {
      mockMarketData.getLiveIndices.mockResolvedValueOnce({
        data: {},
      });

      await store.collectTick();

      // No candles since no last known price and no data
      const candles = store.getCandles('NIFTY', '1m');
      expect(candles.length).toBe(0);
    });

    it('should handle fetch errors gracefully', async () => {
      mockMarketData.getLiveIndices.mockRejectedValueOnce(new Error('Network error'));

      // Should not throw
      await expect(store.collectTick()).resolves.not.toThrow();
    });
  });

  describe('getCandles', () => {
    beforeEach(async () => {
      await store.init();
    });

    it('should return empty array for unknown symbol', () => {
      const candles = store.getCandles('UNKNOWN', '1m');
      expect(candles).toEqual([]);
    });

    it('should return empty array for unknown interval', () => {
      const candles = store.getCandles('NIFTY', '2m');
      expect(candles).toEqual([]);
    });

    it('should respect count parameter', async () => {
      // Add 10 candles
      for (let i = 0; i < 10; i++) {
        await store.collectTick();
      }

      const candles = store.getCandles('NIFTY', '1m', 5);
      expect(candles.length).toBe(5);
    });

    it('should return most recent candles when count < total', async () => {
      const prices = [22000, 22010, 22020, 22030, 22040];
      for (const price of prices) {
        mockMarketData.getLiveIndices.mockResolvedValueOnce({
          data: {
            'NIFTY 50': { price, change: 0, prevClose: 21950, timestamp: new Date().toISOString() },
            'BANK NIFTY': { price: 48000, change: 0, prevClose: 47950, timestamp: new Date().toISOString() },
          },
        });
        await store.collectTick();
      }

      const candles = store.getCandles('NIFTY', '1m', 3);
      expect(candles.length).toBe(3);
      // Should be the last 3
      expect(candles[2].close).toBe(22040);
    });
  });

  describe('_aggregate', () => {
    it('should aggregate 1m candles to 5m using OHLCV rules', () => {
      const baseTime = new Date('2024-01-02T09:15:00.000Z');
      const candles1m = [];

      // 5 candles in the same 5-minute bucket (09:15 - 09:19)
      for (let i = 0; i < 5; i++) {
        const t = new Date(baseTime.getTime() + i * 60_000);
        candles1m.push({
          symbol: 'NIFTY',
          interval: '1m',
          open: 22000 + i * 10,
          high: 22005 + i * 10 + 5,
          low: 21995 + i * 10 - 5,
          close: 22002 + i * 10,
          volume: 100 + i,
          timestamp: t.toISOString(),
        });
      }

      const result = store._aggregate(candles1m, 5);

      expect(result.length).toBe(1);
      expect(result[0].open).toBe(22000); // first open
      expect(result[0].high).toBe(Math.max(...candles1m.map((c) => c.high))); // max high
      expect(result[0].low).toBe(Math.min(...candles1m.map((c) => c.low))); // min low
      expect(result[0].close).toBe(candles1m[4].close); // last close
      expect(result[0].volume).toBe(100 + 101 + 102 + 103 + 104); // sum volume
      expect(result[0].interval).toBe('5m');
    });

    it('should create multiple aggregated candles for multiple buckets', () => {
      const baseTime = new Date('2024-01-02T09:15:00.000Z');
      const candles1m = [];

      // 10 candles spanning two 5-minute buckets
      for (let i = 0; i < 10; i++) {
        const t = new Date(baseTime.getTime() + i * 60_000);
        candles1m.push({
          symbol: 'NIFTY',
          interval: '1m',
          open: 22000 + i,
          high: 22010 + i,
          low: 21990 + i,
          close: 22005 + i,
          volume: 100,
          timestamp: t.toISOString(),
        });
      }

      const result = store._aggregate(candles1m, 5);
      expect(result.length).toBe(2);
    });

    it('should aggregate to 1h correctly', () => {
      const baseTime = new Date('2024-01-02T09:00:00.000Z');
      const candles1m = [];

      // 60 candles for one hour
      for (let i = 0; i < 60; i++) {
        const t = new Date(baseTime.getTime() + i * 60_000);
        candles1m.push({
          symbol: 'NIFTY',
          interval: '1m',
          open: 22000 + i,
          high: 22050 + i,
          low: 21950 + i,
          close: 22025 + i,
          volume: 50,
          timestamp: t.toISOString(),
        });
      }

      const result = store._aggregate(candles1m, 60);
      expect(result.length).toBe(1);
      expect(result[0].interval).toBe('1h');
      expect(result[0].open).toBe(22000); // first open
      expect(result[0].close).toBe(22025 + 59); // last close
      expect(result[0].volume).toBe(50 * 60); // sum volume
    });

    it('should return empty array for empty input', () => {
      const result = store._aggregate([], 5);
      expect(result).toEqual([]);
    });

    it('should return empty array for null input', () => {
      const result = store._aggregate(null, 5);
      expect(result).toEqual([]);
    });
  });

  describe('_loadFromDb', () => {
    it('should load candles from repo for all symbols and intervals', async () => {
      const mockCandles = [
        { symbol: 'NIFTY', interval: '1m', open: 22000, high: 22010, low: 21990, close: 22005, volume: 100, timestamp: '2024-01-02T09:15:00.000Z' },
      ];
      mockRepo.getCandles.mockReturnValue(mockCandles);

      await store._loadFromDb();

      // Should call getCandles for each symbol × interval combination
      expect(mockRepo.getCandles).toHaveBeenCalledTimes(SYMBOLS.length * 4);
    });

    it('should set last known price from most recent 1m candle', async () => {
      mockRepo.getCandles.mockImplementation((symbol, interval) => {
        if (interval === '1m' && symbol === 'NIFTY') {
          return [{ symbol: 'NIFTY', interval: '1m', open: 22100, high: 22110, low: 22090, close: 22105, volume: 50, timestamp: '2024-01-02T09:20:00.000Z' }];
        }
        return [];
      });

      await store._loadFromDb();

      // Now simulate missing data — should interpolate with 22105
      mockMarketData.getLiveIndices.mockResolvedValueOnce({
        data: {
          'NIFTY 50': { price: 0, change: 0, prevClose: 0, timestamp: new Date().toISOString() },
          'BANK NIFTY': { price: 48000, change: 0, prevClose: 47950, timestamp: new Date().toISOString() },
        },
      });

      await store.collectTick();
      const candles = store.getCandles('NIFTY', '1m');
      // Should have the loaded candle (reversed) + interpolated candle
      expect(candles.length).toBe(2);
      expect(candles[1].close).toBe(22105);
    });
  });

  describe('_pruneOldData', () => {
    it('should call repo.pruneOld for each symbol and interval', async () => {
      await store.init();
      store._pruneOldData();

      // 2 symbols × 4 intervals = 8 calls
      expect(mockRepo.pruneOld).toHaveBeenCalledTimes(SYMBOLS.length * Object.keys(RETENTION_DAYS).length);
    });

    it('should prune in-memory buffer based on retention days', async () => {
      await store.init();

      // Add old candles to buffer
      const oldTimestamp = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(); // 10 days ago
      const recentTimestamp = new Date().toISOString();

      store._buffer['NIFTY']['1m'] = [
        { symbol: 'NIFTY', interval: '1m', open: 22000, high: 22000, low: 22000, close: 22000, volume: 0, timestamp: oldTimestamp },
        { symbol: 'NIFTY', interval: '1m', open: 22100, high: 22100, low: 22100, close: 22100, volume: 0, timestamp: recentTimestamp },
      ];

      store._pruneOldData();

      // 1m retention is 5 days, so the 10-day-old candle should be pruned
      const candles = store.getCandles('NIFTY', '1m');
      expect(candles.length).toBe(1);
      expect(candles[0].close).toBe(22100);
    });
  });

  describe('_persistToDb', () => {
    it('should batch insert all buffered candles', async () => {
      await store.init();
      await store.collectTick();

      await store._persistToDb();

      expect(mockRepo.insertBatch).toHaveBeenCalled();
      const insertedCandles = mockRepo.insertBatch.mock.calls[0][0];
      // Should have candles for both symbols across all intervals
      expect(insertedCandles.length).toBeGreaterThan(0);
    });

    it('should not call insertBatch when buffer is empty', async () => {
      await store.init();
      await store._persistToDb();

      expect(mockRepo.insertBatch).not.toHaveBeenCalled();
    });
  });

  describe('_floorToInterval', () => {
    it('should floor to 5-minute boundary', () => {
      const date = new Date('2024-01-02T09:17:30.000Z');
      const result = store._floorToInterval(date, 5);
      expect(result.getUTCMinutes()).toBe(15);
      expect(result.getUTCSeconds()).toBe(0);
    });

    it('should floor to 15-minute boundary', () => {
      const date = new Date('2024-01-02T09:22:45.000Z');
      const result = store._floorToInterval(date, 15);
      expect(result.getUTCMinutes()).toBe(15);
    });

    it('should floor to 60-minute (hourly) boundary', () => {
      const date = new Date('2024-01-02T09:45:00.000Z');
      const result = store._floorToInterval(date, 60);
      expect(result.getUTCMinutes()).toBe(0);
      expect(result.getUTCHours()).toBe(9);
    });
  });

  describe('aggregation correctness property', () => {
    it('aggregated high equals max of component highs', () => {
      const baseTime = new Date('2024-01-02T09:15:00.000Z');
      const highs = [22050, 22080, 22030, 22090, 22060];
      const candles1m = highs.map((h, i) => ({
        symbol: 'NIFTY',
        interval: '1m',
        open: 22000,
        high: h,
        low: 21990,
        close: 22000,
        volume: 100,
        timestamp: new Date(baseTime.getTime() + i * 60_000).toISOString(),
      }));

      const result = store._aggregate(candles1m, 5);
      expect(result[0].high).toBe(Math.max(...highs));
    });

    it('aggregated low equals min of component lows', () => {
      const baseTime = new Date('2024-01-02T09:15:00.000Z');
      const lows = [21990, 21970, 21995, 21960, 21980];
      const candles1m = lows.map((l, i) => ({
        symbol: 'NIFTY',
        interval: '1m',
        open: 22000,
        high: 22050,
        low: l,
        close: 22000,
        volume: 100,
        timestamp: new Date(baseTime.getTime() + i * 60_000).toISOString(),
      }));

      const result = store._aggregate(candles1m, 5);
      expect(result[0].low).toBe(Math.min(...lows));
    });

    it('aggregated volume equals sum of component volumes', () => {
      const baseTime = new Date('2024-01-02T09:15:00.000Z');
      const volumes = [100, 200, 150, 300, 250];
      const candles1m = volumes.map((v, i) => ({
        symbol: 'NIFTY',
        interval: '1m',
        open: 22000,
        high: 22050,
        low: 21990,
        close: 22000,
        volume: v,
        timestamp: new Date(baseTime.getTime() + i * 60_000).toISOString(),
      }));

      const result = store._aggregate(candles1m, 5);
      expect(result[0].volume).toBe(volumes.reduce((a, b) => a + b, 0));
    });
  });
});
