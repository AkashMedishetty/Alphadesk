import { describe, it, expect, beforeEach, vi } from 'vitest';
import AgentPerformanceTracker from '../../services/agentPerformanceTracker.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

function createMockRepos() {
  const performanceRecords = [];
  let idCounter = 0;

  const agentPerformanceRepo = {
    recordContribution: vi.fn((data) => {
      const record = {
        id: ++idCounter,
        agentId: data.agentId,
        signalId: data.signalId,
        agentBias: data.agentBias,
        signalDirection: data.signalDirection,
        confidenceAtSignal: data.confidenceAtSignal ?? null,
        outcome: null,
        pnlContribution: null,
        createdAt: new Date().toISOString(),
      };
      performanceRecords.push(record);
      return record;
    }),
    resolveOutcome: vi.fn((signalId, outcome, pnl) => {
      const matching = performanceRecords.filter(r => r.signalId === signalId);
      if (matching.length === 0) return 0;
      const pnlPerAgent = pnl / matching.length;
      for (const r of matching) {
        r.outcome = outcome;
        r.pnlContribution = pnlPerAgent;
      }
      return matching.length;
    }),
    findBySignal: vi.fn((signalId) => {
      return performanceRecords.filter(r => r.signalId === signalId);
    }),
    findByAgent: vi.fn((agentId) => {
      return performanceRecords.filter(r => r.agentId === agentId);
    }),
  };

  const metricsStore = {};
  const agentMetricsRepo = {
    upsertMetrics: vi.fn((data) => {
      const key = `${data.agentId}:${data.timeWindow}`;
      metricsStore[key] = { ...data };
      return metricsStore[key];
    }),
    getMetrics: vi.fn((agentId, timeWindow) => {
      const key = `${agentId}:${timeWindow}`;
      if (!metricsStore[key]) throw new Error('not found');
      return metricsStore[key];
    }),
    getLeaderboard: vi.fn((timeWindow = 'all') => {
      return Object.values(metricsStore)
        .filter(m => m.timeWindow === timeWindow)
        .sort((a, b) => (b.rewardScore || 0) - (a.rewardScore || 0));
    }),
  };

  const signalRepo = {};

  return { agentPerformanceRepo, agentMetricsRepo, signalRepo, performanceRecords, metricsStore };
}

describe('AgentPerformanceTracker', () => {
  let tracker;
  let mocks;

  beforeEach(() => {
    mocks = createMockRepos();
    tracker = new AgentPerformanceTracker({
      agentPerformanceRepo: mocks.agentPerformanceRepo,
      agentMetricsRepo: mocks.agentMetricsRepo,
      signalRepo: mocks.signalRepo,
    });
  });

  // ─── recordContributions ──────────────────────────────────────────

  describe('recordContributions', () => {
    it('records one contribution per agent', async () => {
      const agentBiases = {
        structbot: { bias: 'BULL', confidence: 80 },
        quantbot: { bias: 'BEAR', confidence: 60 },
        macrobot: { bias: 'BULL', confidence: 70 },
      };

      await tracker.recordContributions('SIG-001', agentBiases, 'BULL');

      expect(mocks.agentPerformanceRepo.recordContribution).toHaveBeenCalledTimes(3);
      expect(mocks.agentPerformanceRepo.recordContribution).toHaveBeenCalledWith({
        agentId: 'structbot',
        signalId: 'SIG-001',
        agentBias: 'BULL',
        signalDirection: 'BULL',
        confidenceAtSignal: 80,
      });
      expect(mocks.agentPerformanceRepo.recordContribution).toHaveBeenCalledWith({
        agentId: 'quantbot',
        signalId: 'SIG-001',
        agentBias: 'BEAR',
        signalDirection: 'BULL',
        confidenceAtSignal: 60,
      });
    });

    it('handles missing confidence gracefully', async () => {
      const agentBiases = {
        structbot: { bias: 'BULL' },
      };

      await tracker.recordContributions('SIG-002', agentBiases, 'BULL');

      expect(mocks.agentPerformanceRepo.recordContribution).toHaveBeenCalledWith({
        agentId: 'structbot',
        signalId: 'SIG-002',
        agentBias: 'BULL',
        signalDirection: 'BULL',
        confidenceAtSignal: null,
      });
    });

    it('does not throw on repo error', async () => {
      mocks.agentPerformanceRepo.recordContribution.mockImplementation(() => {
        throw new Error('DB error');
      });

      await expect(
        tracker.recordContributions('SIG-003', { structbot: { bias: 'BULL', confidence: 50 } }, 'BULL')
      ).resolves.not.toThrow();
    });
  });

  // ─── resolveSignal ────────────────────────────────────────────────

  describe('resolveSignal', () => {
    it('resolves outcome and recomputes metrics for affected agents', async () => {
      // Setup: record contributions first
      await tracker.recordContributions('SIG-010', {
        structbot: { bias: 'BULL', confidence: 80 },
        quantbot: { bias: 'BULL', confidence: 70 },
      }, 'BULL');

      await tracker.resolveSignal('SIG-010', 'WIN', 1000);

      expect(mocks.agentPerformanceRepo.resolveOutcome).toHaveBeenCalledWith('SIG-010', 'WIN', 1000);
      // Metrics should be upserted for both agents across all time windows
      expect(mocks.agentMetricsRepo.upsertMetrics).toHaveBeenCalled();
    });

    it('handles signal with no agent records gracefully', async () => {
      mocks.agentPerformanceRepo.resolveOutcome.mockReturnValue(0);

      await expect(tracker.resolveSignal('SIG-UNKNOWN', 'WIN', 500)).resolves.not.toThrow();
    });

    it('does not throw on repo error', async () => {
      mocks.agentPerformanceRepo.resolveOutcome.mockImplementation(() => {
        throw new Error('DB error');
      });

      await expect(tracker.resolveSignal('SIG-ERR', 'LOSS', -200)).resolves.not.toThrow();
    });
  });

  // ─── computeRewardScore ───────────────────────────────────────────

  describe('computeRewardScore', () => {
    it('returns 0.5 for agents with fewer than 10 resolved signals', async () => {
      // Only 3 resolved records
      for (let i = 0; i < 3; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'structbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 80,
          outcome: 'WIN',
          pnlContribution: 100,
          createdAt: new Date().toISOString(),
        });
      }

      const score = await tracker.computeRewardScore('structbot', 'all');
      expect(score).toBe(0.5);
    });

    it('computes a score between 0 and 1 for agents with sufficient data', async () => {
      // Create 15 resolved records for structbot
      for (let i = 0; i < 15; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'structbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 70,
          outcome: i < 10 ? 'WIN' : 'LOSS',
          pnlContribution: i < 10 ? 200 : -100,
          createdAt: new Date().toISOString(),
        });
      }

      const score = await tracker.computeRewardScore('structbot', 'all');
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    });

    it('returns higher score for better-performing agents', async () => {
      // Good agent: 12/15 correct
      for (let i = 0; i < 15; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'goodbot',
          signalId: `SIG-G-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 75,
          outcome: i < 12 ? 'WIN' : 'LOSS',
          pnlContribution: i < 12 ? 300 : -100,
          createdAt: new Date().toISOString(),
        });
      }

      // Bad agent: 3/15 correct
      for (let i = 0; i < 15; i++) {
        mocks.performanceRecords.push({
          id: 100 + i,
          agentId: 'badbot',
          signalId: `SIG-B-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 75,
          outcome: i < 3 ? 'WIN' : 'LOSS',
          pnlContribution: i < 3 ? 300 : -100,
          createdAt: new Date().toISOString(),
        });
      }

      const goodScore = await tracker.computeRewardScore('goodbot', 'all');
      const badScore = await tracker.computeRewardScore('badbot', 'all');

      expect(goodScore).toBeGreaterThan(badScore);
    });

    it('does not throw on error, returns 0.5', async () => {
      mocks.agentPerformanceRepo.findByAgent.mockImplementation(() => {
        throw new Error('DB error');
      });

      const score = await tracker.computeRewardScore('structbot', 'all');
      expect(score).toBe(0.5);
    });
  });

  // ─── getPerformanceWeight ─────────────────────────────────────────

  describe('getPerformanceWeight', () => {
    it('returns 1.0 for agents with fewer than 10 resolved signals', async () => {
      for (let i = 0; i < 5; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'newbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 70,
          outcome: 'WIN',
          pnlContribution: 100,
          createdAt: new Date().toISOString(),
        });
      }

      const weight = await tracker.getPerformanceWeight('newbot');
      expect(weight).toBe(1.0);
    });

    it('returns weight clamped between 0.5 and 2.0', async () => {
      // Create enough data for the agent
      for (let i = 0; i < 15; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'testbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 80,
          outcome: 'WIN',
          pnlContribution: 200,
          createdAt: new Date().toISOString(),
        });
      }

      const weight = await tracker.getPerformanceWeight('testbot');
      expect(weight).toBeGreaterThanOrEqual(0.5);
      expect(weight).toBeLessThanOrEqual(2.0);
    });

    it('does not throw on error, returns 1.0', async () => {
      mocks.agentPerformanceRepo.findByAgent.mockImplementation(() => {
        throw new Error('DB error');
      });

      const weight = await tracker.getPerformanceWeight('structbot');
      expect(weight).toBe(1.0);
    });
  });

  // ─── getLeaderboard ───────────────────────────────────────────────

  describe('getLeaderboard', () => {
    it('returns leaderboard data from metrics repo', async () => {
      mocks.agentMetricsRepo.upsertMetrics({
        agentId: 'structbot',
        timeWindow: 'all',
        rewardScore: 0.8,
        performanceWeight: 1.4,
      });
      mocks.agentMetricsRepo.upsertMetrics({
        agentId: 'quantbot',
        timeWindow: 'all',
        rewardScore: 0.6,
        performanceWeight: 1.0,
      });

      const leaderboard = await tracker.getLeaderboard();
      expect(leaderboard).toHaveLength(2);
      expect(leaderboard[0].agentId).toBe('structbot');
      expect(leaderboard[1].agentId).toBe('quantbot');
    });

    it('returns empty array on error', async () => {
      mocks.agentMetricsRepo.getLeaderboard.mockImplementation(() => {
        throw new Error('DB error');
      });

      const leaderboard = await tracker.getLeaderboard();
      expect(leaderboard).toEqual([]);
    });
  });

  // ─── _recomputeMetrics ────────────────────────────────────────────

  describe('_recomputeMetrics', () => {
    it('upserts metrics for all time windows', async () => {
      for (let i = 0; i < 12; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'structbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 75,
          outcome: i < 8 ? 'WIN' : 'LOSS',
          pnlContribution: i < 8 ? 150 : -80,
          createdAt: new Date().toISOString(),
        });
      }

      await tracker._recomputeMetrics('structbot');

      // Should upsert for 7d, 30d, all
      expect(mocks.agentMetricsRepo.upsertMetrics).toHaveBeenCalledTimes(3);

      const calls = mocks.agentMetricsRepo.upsertMetrics.mock.calls;
      const windows = calls.map(c => c[0].timeWindow);
      expect(windows).toContain('7d');
      expect(windows).toContain('30d');
      expect(windows).toContain('all');
    });

    it('computes correct win rate and correct calls', async () => {
      // 10 records: 7 wins (bias matched direction), 3 losses
      for (let i = 0; i < 10; i++) {
        mocks.performanceRecords.push({
          id: i + 1,
          agentId: 'calcbot',
          signalId: `SIG-${i}`,
          agentBias: 'BULL',
          signalDirection: 'BULL',
          confidenceAtSignal: 70,
          outcome: i < 7 ? 'WIN' : 'LOSS',
          pnlContribution: i < 7 ? 100 : -50,
          createdAt: new Date().toISOString(),
        });
      }

      await tracker._recomputeMetrics('calcbot');

      // Check the 'all' window call
      const allCall = mocks.agentMetricsRepo.upsertMetrics.mock.calls.find(
        c => c[0].timeWindow === 'all'
      );
      expect(allCall).toBeDefined();
      expect(allCall[0].totalSignals).toBe(10);
      expect(allCall[0].correctCalls).toBe(7);
      expect(allCall[0].winRate).toBeCloseTo(0.7);
    });

    it('does not throw on error', async () => {
      mocks.agentPerformanceRepo.findByAgent.mockImplementation(() => {
        throw new Error('DB error');
      });

      await expect(tracker._recomputeMetrics('structbot')).resolves.not.toThrow();
    });
  });
});
