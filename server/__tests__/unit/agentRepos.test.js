import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { initializeDb, _resetForTesting } from '../../db/database.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

let agentPerformanceRepo, agentMetricsRepo, challengeRoundRepo, priceSeriesRepo;
let signalRepo, userRepo;

describe('Agent Intelligence Repositories', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'alphadesk-agent-repo-test-'));
    _resetForTesting();
    initializeDb(join(tmpDir, 'test.db'));

    agentPerformanceRepo = await import('../../db/repositories/agentPerformanceRepo.js');
    agentMetricsRepo = await import('../../db/repositories/agentMetricsRepo.js');
    challengeRoundRepo = await import('../../db/repositories/challengeRoundRepo.js');
    priceSeriesRepo = await import('../../db/repositories/priceSeriesRepo.js');
    signalRepo = await import('../../db/repositories/signalRepo.js');
    userRepo = await import('../../db/repositories/userRepo.js');
  });

  afterEach(() => {
    _resetForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Helper: create a test user */
  function createTestUser() {
    return userRepo.create({
      username: 'testuser',
      email: 'test@example.com',
      passwordHash: '$2b$10$fakehashvalue',
    });
  }

  /** Helper: create a test signal */
  function createTestSignal(userId) {
    return signalRepo.create({
      userId,
      direction: 'BULL',
      instrument: 'NIFTY 23100 CE',
      action: 'BUY',
      entry: 100,
      target: 150,
      stopLoss: 80,
      confidence: 75,
      consensus: 8,
      riskVerdict: 'APPROVED',
    });
  }

  // ─── agentPerformanceRepo ─────────────────────────────────────────

  describe('agentPerformanceRepo', () => {
    it('recordContribution creates a performance record', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);

      const record = agentPerformanceRepo.recordContribution({
        agentId: 'structbot',
        signalId: signal.id,
        agentBias: 'BULL',
        signalDirection: 'BULL',
        confidenceAtSignal: 80,
      });

      expect(record.id).toBeTypeOf('number');
      expect(record.agentId).toBe('structbot');
      expect(record.signalId).toBe(signal.id);
      expect(record.agentBias).toBe('BULL');
      expect(record.signalDirection).toBe('BULL');
      expect(record.confidenceAtSignal).toBe(80);
      expect(record.outcome).toBeNull();
      expect(record.pnlContribution).toBeNull();
      expect(record.createdAt).toBeTruthy();
    });

    it('resolveOutcome updates all records for a signal', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);

      agentPerformanceRepo.recordContribution({
        agentId: 'structbot',
        signalId: signal.id,
        agentBias: 'BULL',
        signalDirection: 'BULL',
      });
      agentPerformanceRepo.recordContribution({
        agentId: 'quantbot',
        signalId: signal.id,
        agentBias: 'BEAR',
        signalDirection: 'BULL',
      });

      const count = agentPerformanceRepo.resolveOutcome(signal.id, 'WIN', 1000);
      expect(count).toBe(2);

      const records = agentPerformanceRepo.findBySignal(signal.id);
      expect(records).toHaveLength(2);
      expect(records[0].outcome).toBe('WIN');
      expect(records[0].pnlContribution).toBe(500);
      expect(records[1].outcome).toBe('WIN');
      expect(records[1].pnlContribution).toBe(500);
    });

    it('resolveOutcome returns 0 for unknown signal', () => {
      const count = agentPerformanceRepo.resolveOutcome('SIG-NONEXISTENT', 'WIN', 100);
      expect(count).toBe(0);
    });

    it('findByAgent returns records for a specific agent', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);

      agentPerformanceRepo.recordContribution({
        agentId: 'structbot',
        signalId: signal.id,
        agentBias: 'BULL',
        signalDirection: 'BULL',
      });
      agentPerformanceRepo.recordContribution({
        agentId: 'quantbot',
        signalId: signal.id,
        agentBias: 'BEAR',
        signalDirection: 'BULL',
      });

      const records = agentPerformanceRepo.findByAgent('structbot');
      expect(records).toHaveLength(1);
      expect(records[0].agentId).toBe('structbot');
    });

    it('findByAgent respects limit', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);

      for (let i = 0; i < 5; i++) {
        agentPerformanceRepo.recordContribution({
          agentId: 'structbot',
          signalId: signal.id,
          agentBias: 'BULL',
          signalDirection: 'BULL',
        });
      }

      const records = agentPerformanceRepo.findByAgent('structbot', { limit: 3 });
      expect(records).toHaveLength(3);
    });

    it('findBySignal returns all agents for a signal', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);

      agentPerformanceRepo.recordContribution({
        agentId: 'structbot',
        signalId: signal.id,
        agentBias: 'BULL',
        signalDirection: 'BULL',
      });
      agentPerformanceRepo.recordContribution({
        agentId: 'macrobot',
        signalId: signal.id,
        agentBias: 'BULL',
        signalDirection: 'BULL',
      });

      const records = agentPerformanceRepo.findBySignal(signal.id);
      expect(records).toHaveLength(2);
    });

    it('findById throws NotFoundError for missing record', () => {
      expect(() => agentPerformanceRepo.findById(9999)).toThrow('not found');
    });
  });

  // ─── agentMetricsRepo ─────────────────────────────────────────────

  describe('agentMetricsRepo', () => {
    it('upsertMetrics creates new metrics', () => {
      const metrics = agentMetricsRepo.upsertMetrics({
        agentId: 'structbot',
        timeWindow: '7d',
        winRate: 0.65,
        totalSignals: 20,
        correctCalls: 13,
        avgWinConfidence: 78,
        avgLossConfidence: 62,
        pnlContribution: 5000,
        rewardScore: 0.72,
        performanceWeight: 1.3,
      });

      expect(metrics.agentId).toBe('structbot');
      expect(metrics.timeWindow).toBe('7d');
      expect(metrics.winRate).toBe(0.65);
      expect(metrics.totalSignals).toBe(20);
      expect(metrics.correctCalls).toBe(13);
      expect(metrics.avgWinConfidence).toBe(78);
      expect(metrics.avgLossConfidence).toBe(62);
      expect(metrics.pnlContribution).toBe(5000);
      expect(metrics.rewardScore).toBe(0.72);
      expect(metrics.performanceWeight).toBe(1.3);
      expect(metrics.updatedAt).toBeTruthy();
    });

    it('upsertMetrics updates existing metrics', () => {
      agentMetricsRepo.upsertMetrics({
        agentId: 'structbot',
        timeWindow: '7d',
        winRate: 0.5,
        totalSignals: 10,
        correctCalls: 5,
      });

      const updated = agentMetricsRepo.upsertMetrics({
        agentId: 'structbot',
        timeWindow: '7d',
        winRate: 0.7,
        totalSignals: 20,
        correctCalls: 14,
      });

      expect(updated.winRate).toBe(0.7);
      expect(updated.totalSignals).toBe(20);
      expect(updated.correctCalls).toBe(14);
    });

    it('getMetrics returns metrics for agent and window', () => {
      agentMetricsRepo.upsertMetrics({
        agentId: 'quantbot',
        timeWindow: '30d',
        winRate: 0.55,
        totalSignals: 40,
        correctCalls: 22,
      });

      const metrics = agentMetricsRepo.getMetrics('quantbot', '30d');
      expect(metrics.agentId).toBe('quantbot');
      expect(metrics.timeWindow).toBe('30d');
      expect(metrics.winRate).toBe(0.55);
    });

    it('getMetrics throws NotFoundError for missing metrics', () => {
      expect(() => agentMetricsRepo.getMetrics('nonexistent', '7d')).toThrow('not found');
    });

    it('getLeaderboard returns agents ranked by reward score', () => {
      agentMetricsRepo.upsertMetrics({
        agentId: 'structbot',
        timeWindow: 'all',
        rewardScore: 0.8,
      });
      agentMetricsRepo.upsertMetrics({
        agentId: 'quantbot',
        timeWindow: 'all',
        rewardScore: 0.6,
      });
      agentMetricsRepo.upsertMetrics({
        agentId: 'macrobot',
        timeWindow: 'all',
        rewardScore: 0.9,
      });

      const leaderboard = agentMetricsRepo.getLeaderboard('all');
      expect(leaderboard).toHaveLength(3);
      expect(leaderboard[0].agentId).toBe('macrobot');
      expect(leaderboard[1].agentId).toBe('structbot');
      expect(leaderboard[2].agentId).toBe('quantbot');
    });
  });

  // ─── challengeRoundRepo ───────────────────────────────────────────

  describe('challengeRoundRepo', () => {
    it('create stores a challenge round', () => {
      const round = challengeRoundRepo.create({
        roundDate: '2024-06-15',
        results: { agents: [{ id: 'structbot', score: 0.8 }] },
      });

      expect(round.id).toBeTypeOf('number');
      expect(round.roundDate).toBe('2024-06-15');
      expect(round.results).toEqual({ agents: [{ id: 'structbot', score: 0.8 }] });
      expect(round.createdAt).toBeTruthy();
    });

    it('create rejects duplicate round_date', () => {
      challengeRoundRepo.create({ roundDate: '2024-06-15', results: { a: 1 } });
      expect(() => challengeRoundRepo.create({ roundDate: '2024-06-15', results: { b: 2 } })).toThrow();
    });

    it('findRecent returns rounds ordered by date descending', () => {
      challengeRoundRepo.create({ roundDate: '2024-06-13', results: { day: 1 } });
      challengeRoundRepo.create({ roundDate: '2024-06-15', results: { day: 3 } });
      challengeRoundRepo.create({ roundDate: '2024-06-14', results: { day: 2 } });

      const recent = challengeRoundRepo.findRecent(2);
      expect(recent).toHaveLength(2);
      expect(recent[0].roundDate).toBe('2024-06-15');
      expect(recent[1].roundDate).toBe('2024-06-14');
    });

    it('findByDate returns the correct round', () => {
      challengeRoundRepo.create({ roundDate: '2024-06-15', results: { test: true } });
      const round = challengeRoundRepo.findByDate('2024-06-15');
      expect(round.roundDate).toBe('2024-06-15');
      expect(round.results).toEqual({ test: true });
    });

    it('findByDate throws NotFoundError for missing date', () => {
      expect(() => challengeRoundRepo.findByDate('2099-01-01')).toThrow('not found');
    });
  });

  // ─── priceSeriesRepo ──────────────────────────────────────────────

  describe('priceSeriesRepo', () => {
    it('insertCandle stores a candle', () => {
      const candle = priceSeriesRepo.insertCandle({
        symbol: 'NIFTY',
        interval: '1m',
        open: 23100,
        high: 23150,
        low: 23080,
        close: 23120,
        volume: 50000,
        timestamp: '2024-06-15T09:15:00',
      });

      expect(candle.id).toBeTypeOf('number');
      expect(candle.symbol).toBe('NIFTY');
      expect(candle.interval).toBe('1m');
      expect(candle.open).toBe(23100);
      expect(candle.high).toBe(23150);
      expect(candle.low).toBe(23080);
      expect(candle.close).toBe(23120);
      expect(candle.volume).toBe(50000);
      expect(candle.timestamp).toBe('2024-06-15T09:15:00');
    });

    it('insertCandle replaces on duplicate (symbol, interval, timestamp)', () => {
      priceSeriesRepo.insertCandle({
        symbol: 'NIFTY',
        interval: '1m',
        open: 100,
        high: 110,
        low: 90,
        close: 105,
        volume: 1000,
        timestamp: '2024-06-15T09:15:00',
      });

      const replaced = priceSeriesRepo.insertCandle({
        symbol: 'NIFTY',
        interval: '1m',
        open: 200,
        high: 210,
        low: 190,
        close: 205,
        volume: 2000,
        timestamp: '2024-06-15T09:15:00',
      });

      expect(replaced.open).toBe(200);
      const candles = priceSeriesRepo.getCandles('NIFTY', '1m');
      expect(candles).toHaveLength(1);
      expect(candles[0].open).toBe(200);
    });

    it('insertBatch inserts multiple candles in a transaction', () => {
      const candles = [
        { symbol: 'NIFTY', interval: '5m', open: 100, high: 110, low: 90, close: 105, volume: 1000, timestamp: '2024-06-15T09:15:00' },
        { symbol: 'NIFTY', interval: '5m', open: 105, high: 115, low: 95, close: 110, volume: 1200, timestamp: '2024-06-15T09:20:00' },
        { symbol: 'NIFTY', interval: '5m', open: 110, high: 120, low: 100, close: 115, volume: 800, timestamp: '2024-06-15T09:25:00' },
      ];

      const count = priceSeriesRepo.insertBatch(candles);
      expect(count).toBe(3);

      const stored = priceSeriesRepo.getCandles('NIFTY', '5m');
      expect(stored).toHaveLength(3);
    });

    it('getCandles returns candles ordered by timestamp descending', () => {
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '15m', open: 100, high: 110, low: 90, close: 105, volume: 1000, timestamp: '2024-06-15T09:15:00' });
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '15m', open: 105, high: 115, low: 95, close: 110, volume: 1200, timestamp: '2024-06-15T09:30:00' });
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '15m', open: 110, high: 120, low: 100, close: 115, volume: 800, timestamp: '2024-06-15T09:45:00' });

      const candles = priceSeriesRepo.getCandles('NIFTY', '15m');
      expect(candles).toHaveLength(3);
      expect(candles[0].timestamp).toBe('2024-06-15T09:45:00');
      expect(candles[2].timestamp).toBe('2024-06-15T09:15:00');
    });

    it('getCandles respects count limit', () => {
      for (let i = 0; i < 5; i++) {
        priceSeriesRepo.insertCandle({
          symbol: 'BANKNIFTY',
          interval: '1h',
          open: 48000 + i * 100,
          high: 48100 + i * 100,
          low: 47900 + i * 100,
          close: 48050 + i * 100,
          volume: 10000,
          timestamp: `2024-06-15T${9 + i}:00:00`,
        });
      }

      const candles = priceSeriesRepo.getCandles('BANKNIFTY', '1h', 3);
      expect(candles).toHaveLength(3);
    });

    it('getCandles filters by symbol and interval', () => {
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '1m', open: 100, high: 110, low: 90, close: 105, volume: 1000, timestamp: '2024-06-15T09:15:00' });
      priceSeriesRepo.insertCandle({ symbol: 'BANKNIFTY', interval: '1m', open: 48000, high: 48100, low: 47900, close: 48050, volume: 5000, timestamp: '2024-06-15T09:15:00' });
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '5m', open: 100, high: 110, low: 90, close: 105, volume: 3000, timestamp: '2024-06-15T09:15:00' });

      const nifty1m = priceSeriesRepo.getCandles('NIFTY', '1m');
      expect(nifty1m).toHaveLength(1);
      expect(nifty1m[0].symbol).toBe('NIFTY');
      expect(nifty1m[0].interval).toBe('1m');
    });

    it('pruneOld deletes candles before a given timestamp', () => {
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '1m', open: 100, high: 110, low: 90, close: 105, volume: 1000, timestamp: '2024-06-10T09:15:00' });
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '1m', open: 105, high: 115, low: 95, close: 110, volume: 1200, timestamp: '2024-06-14T09:15:00' });
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '1m', open: 110, high: 120, low: 100, close: 115, volume: 800, timestamp: '2024-06-15T09:15:00' });

      const deleted = priceSeriesRepo.pruneOld('NIFTY', '1m', '2024-06-14T00:00:00');
      expect(deleted).toBe(1);

      const remaining = priceSeriesRepo.getCandles('NIFTY', '1m');
      expect(remaining).toHaveLength(2);
    });

    it('pruneOld returns 0 when nothing to prune', () => {
      priceSeriesRepo.insertCandle({ symbol: 'NIFTY', interval: '1m', open: 100, high: 110, low: 90, close: 105, volume: 1000, timestamp: '2024-06-15T09:15:00' });
      const deleted = priceSeriesRepo.pruneOld('NIFTY', '1m', '2024-01-01T00:00:00');
      expect(deleted).toBe(0);
    });
  });
});
