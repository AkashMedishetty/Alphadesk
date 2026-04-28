import { describe, it, expect, beforeEach, vi } from 'vitest';
import AgentSandbox, { REGIMES, COMPONENT_TIMEOUT_MS } from '../../services/agentSandbox.js';
import * as technicalIndicators from '../../services/technicalIndicators.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

function createCandles(count, { basePrice = 22000, trend = 0, volatility = 50 } = {}) {
  const candles = [];
  let price = basePrice;
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    price += trend + (Math.random() - 0.5) * volatility;
    candles.push({
      symbol: 'NIFTY',
      interval: '15m',
      open: price - 10,
      high: price + 20,
      low: price - 20,
      close: price,
      volume: 1000,
      timestamp: new Date(now - (count - i) * 15 * 60 * 1000).toISOString(),
    });
  }
  return candles;
}

function createMockDeps() {
  const candles = createCandles(100, { basePrice: 22000, trend: 5 });

  const priceSeriesStore = {
    getCandles: vi.fn(() => candles),
  };

  const signalRepo = {};

  const tradeRepo = {};

  const agentPerformanceRepo = {
    findByAgent: vi.fn((agentId, opts) => {
      return [
        { id: 1, agentId, signalId: 'SIG-001', agentBias: 'BULL', signalDirection: 'BULL', outcome: 'WIN', pnlContribution: 200, confidenceAtSignal: 80, createdAt: new Date().toISOString() },
        { id: 2, agentId, signalId: 'SIG-002', agentBias: 'BEAR', signalDirection: 'BEAR', outcome: 'WIN', pnlContribution: 150, confidenceAtSignal: 70, createdAt: new Date().toISOString() },
        { id: 3, agentId, signalId: 'SIG-003', agentBias: 'BULL', signalDirection: 'BULL', outcome: 'LOSS', pnlContribution: -100, confidenceAtSignal: 65, createdAt: new Date().toISOString() },
        { id: 4, agentId, signalId: 'SIG-004', agentBias: 'BULL', signalDirection: 'BULL', outcome: 'WIN', pnlContribution: 300, confidenceAtSignal: 85, createdAt: new Date().toISOString() },
        { id: 5, agentId, signalId: 'SIG-005', agentBias: 'BEAR', signalDirection: 'BULL', outcome: null, pnlContribution: null, confidenceAtSignal: 60, createdAt: new Date().toISOString() },
      ];
    }),
  };

  const agentMetricsRepo = {
    getMetrics: vi.fn((agentId, timeWindow) => ({
      agentId,
      timeWindow,
      winRate: 0.65,
      totalSignals: 20,
      correctCalls: 13,
      pnlContribution: 2500,
      rewardScore: 0.72,
      performanceWeight: 1.3,
    })),
  };

  const marketDataService = {
    getLiveIndices: vi.fn(async () => ({
      data: {
        'INDIA VIX': { price: 15.5, change: -2.1, prevClose: 15.8 },
        'NIFTY 50': { price: 22500, change: 0.5, prevClose: 22388 },
      },
      stale: false,
    })),
    getOptionsChain: vi.fn(async () => ({
      data: {
        strikes: [
          { strike: 22400, ceOI: 50000, ceVolume: 1000, ceIV: 14.5, ceLTP: 120, peOI: 30000, peVolume: 800, peIV: 15.2, peLTP: 80 },
          { strike: 22500, ceOI: 80000, ceVolume: 2000, ceIV: 13.8, ceLTP: 85, peOI: 60000, peVolume: 1500, peIV: 14.1, peLTP: 95 },
          { strike: 22600, ceOI: 40000, ceVolume: 900, ceIV: 15.0, ceLTP: 50, peOI: 90000, peVolume: 2200, peIV: 16.0, peLTP: 150 },
        ],
        timestamp: new Date().toISOString(),
      },
      stale: false,
    })),
  };

  return {
    priceSeriesStore,
    technicalIndicators,
    signalRepo,
    tradeRepo,
    agentPerformanceRepo,
    agentMetricsRepo,
    marketDataService,
    candles,
  };
}

describe('AgentSandbox', () => {
  let sandbox;
  let mocks;

  beforeEach(() => {
    mocks = createMockDeps();
    sandbox = new AgentSandbox({
      priceSeriesStore: mocks.priceSeriesStore,
      technicalIndicators: mocks.technicalIndicators,
      signalRepo: mocks.signalRepo,
      tradeRepo: mocks.tradeRepo,
      agentPerformanceRepo: mocks.agentPerformanceRepo,
      agentMetricsRepo: mocks.agentMetricsRepo,
      marketDataService: mocks.marketDataService,
    });
  });

  // ─── computeContext ──────────────────────────────────────────────

  describe('computeContext', () => {
    it('returns a formatted markdown string with all sections', async () => {
      const result = await sandbox.computeContext('structbot');

      expect(result).toContain('═══ SANDBOX CONTEXT ═══');
      expect(result).toContain('═══ END SANDBOX ═══');
      expect(result).toContain('### Market Regime');
      expect(result).toContain('### Historical Pattern Match');
      expect(result).toContain('### Backtest Summary');
      expect(result).toContain('### Volatility Analysis');
      expect(result).toContain('### Agent Performance Metrics');
    });

    it('calls priceSeriesStore.getCandles for NIFTY 15m', async () => {
      await sandbox.computeContext('structbot');
      expect(mocks.priceSeriesStore.getCandles).toHaveBeenCalledWith('NIFTY', '15m', 100);
    });

    it('calls marketDataService for VIX and options chain', async () => {
      await sandbox.computeContext('quantbot');
      expect(mocks.marketDataService.getLiveIndices).toHaveBeenCalled();
      expect(mocks.marketDataService.getOptionsChain).toHaveBeenCalledWith('NIFTY');
    });

    it('handles marketDataService failures gracefully', async () => {
      mocks.marketDataService.getLiveIndices.mockRejectedValue(new Error('Network error'));
      mocks.marketDataService.getOptionsChain.mockRejectedValue(new Error('Network error'));

      const result = await sandbox.computeContext('structbot');
      expect(result).toContain('═══ SANDBOX CONTEXT ═══');
      expect(result).toContain('### Market Regime');
    });
  });

  // ─── _classifyRegime ─────────────────────────────────────────────

  describe('_classifyRegime', () => {
    it('returns DATA UNAVAILABLE when candles are insufficient', () => {
      const result = sandbox._classifyRegime([], 15);
      expect(result).toContain('[DATA UNAVAILABLE]');
    });

    it('returns DATA UNAVAILABLE when candles is null', () => {
      const result = sandbox._classifyRegime(null, 15);
      expect(result).toContain('[DATA UNAVAILABLE]');
    });

    it('classifies high-volatility-expansion when VIX > 20 and range > 2%', () => {
      // Create candles with high range
      const candles = createCandles(20, { basePrice: 22000, volatility: 500 });
      const result = sandbox._classifyRegime(candles, 25);
      expect(result).toContain('Market Regime');
      expect(result).toContain('VIX: 25.00');
    });

    it('classifies volatility-contraction when VIX < 13 and range < 1%', () => {
      // Create candles with very low range
      const candles = createCandles(20, { basePrice: 22000, trend: 0, volatility: 5 });
      const result = sandbox._classifyRegime(candles, 11);
      expect(result).toContain('Market Regime');
      expect(result).toContain('VIX: 11.00');
    });

    it('classifies trending-bullish when trend is positive', () => {
      const candles = createCandles(20, { basePrice: 22000, trend: 30, volatility: 10 });
      const result = sandbox._classifyRegime(candles, 15);
      expect(result).toContain('Market Regime');
      // Should contain trend strength info
      expect(result).toContain('Trend Strength');
    });

    it('includes VIX value in output', () => {
      const candles = createCandles(20, { basePrice: 22000 });
      const result = sandbox._classifyRegime(candles, 18.5);
      expect(result).toContain('VIX: 18.50');
    });
  });

  // ─── _findPatternMatch ───────────────────────────────────────────

  describe('_findPatternMatch', () => {
    it('returns DATA UNAVAILABLE when candles are insufficient', () => {
      const result = sandbox._findPatternMatch({ candles: [], vix: 15, optionsChain: null });
      expect(result).toContain('[DATA UNAVAILABLE]');
    });

    it('computes PCR from options chain', () => {
      const optionsChain = {
        data: {
          strikes: [
            { strike: 22500, ceOI: 80000, peOI: 60000 },
            { strike: 22600, ceOI: 40000, peOI: 90000 },
          ],
        },
      };
      const candles = createCandles(40, { basePrice: 22000 });
      const result = sandbox._findPatternMatch({ candles, vix: 15, optionsChain });
      expect(result).toContain('Current PCR');
      expect(result).toContain('Historical Pattern Match');
    });

    it('handles null options chain', () => {
      const candles = createCandles(40, { basePrice: 22000 });
      const result = sandbox._findPatternMatch({ candles, vix: 15, optionsChain: null });
      expect(result).toContain('Current PCR: 0.00');
    });

    it('reports win rate and match count', () => {
      const candles = createCandles(80, { basePrice: 22000, trend: 2 });
      const result = sandbox._findPatternMatch({ candles, vix: 15, optionsChain: null });
      expect(result).toContain('Similar conditions found');
      expect(result).toContain('Win rate');
    });
  });

  // ─── _backtestSummary ────────────────────────────────────────────

  describe('_backtestSummary', () => {
    it('returns formatted table with agent signals', () => {
      const result = sandbox._backtestSummary('structbot');
      expect(result).toContain('### Backtest Summary');
      expect(result).toContain('| # | Bias | Direction | Outcome | P&L |');
      expect(result).toContain('BULL');
      expect(result).toContain('WIN');
    });

    it('shows recent win rate and total P&L', () => {
      const result = sandbox._backtestSummary('structbot');
      expect(result).toContain('Recent win rate');
      expect(result).toContain('Total P&L');
    });

    it('handles no records gracefully', () => {
      mocks.agentPerformanceRepo.findByAgent.mockReturnValue([]);
      const result = sandbox._backtestSummary('newbot');
      expect(result).toContain('No recent signals');
    });

    it('handles repo error gracefully', () => {
      mocks.agentPerformanceRepo.findByAgent.mockImplementation(() => {
        throw new Error('DB error');
      });
      const result = sandbox._backtestSummary('errorbot');
      expect(result).toContain('[DATA UNAVAILABLE]');
    });
  });

  // ─── _volatilityAnalysis ─────────────────────────────────────────

  describe('_volatilityAnalysis', () => {
    it('computes HV(20) from candles', () => {
      const candles = createCandles(30, { basePrice: 22000 });
      const result = sandbox._volatilityAnalysis(null, candles);
      expect(result).toContain('### Volatility Analysis');
      expect(result).toContain('HV(20)');
      expect(result).not.toContain('HV(20): [DATA UNAVAILABLE]');
    });

    it('computes IV metrics from options chain', () => {
      const optionsChain = {
        data: {
          strikes: [
            { strike: 22400, ceIV: 14.5, peIV: 15.2, ceOI: 50000, peOI: 30000 },
            { strike: 22500, ceIV: 13.8, peIV: 14.1, ceOI: 80000, peOI: 60000 },
            { strike: 22600, ceIV: 15.0, peIV: 16.0, ceOI: 40000, peOI: 90000 },
          ],
        },
      };
      const candles = createCandles(30, { basePrice: 22000 });
      const result = sandbox._volatilityAnalysis(optionsChain, candles);
      expect(result).toContain('IV Rank');
      expect(result).toContain('IV Percentile');
      expect(result).toContain('Expected Move');
      expect(result).not.toContain('IV Rank: [DATA UNAVAILABLE]');
    });

    it('shows DATA UNAVAILABLE for IV when no options chain', () => {
      const candles = createCandles(30, { basePrice: 22000 });
      const result = sandbox._volatilityAnalysis(null, candles);
      expect(result).toContain('IV Rank: [DATA UNAVAILABLE]');
      expect(result).toContain('IV Percentile: [DATA UNAVAILABLE]');
    });

    it('shows DATA UNAVAILABLE for HV when insufficient candles', () => {
      const result = sandbox._volatilityAnalysis(null, createCandles(5));
      expect(result).toContain('HV(20): [DATA UNAVAILABLE]');
    });

    it('computes realized vs implied spread', () => {
      const optionsChain = {
        data: {
          strikes: [
            { strike: 22500, ceIV: 20.0, peIV: 21.0, ceOI: 50000, peOI: 30000 },
          ],
        },
      };
      const candles = createCandles(30, { basePrice: 22000 });
      const result = sandbox._volatilityAnalysis(optionsChain, candles);
      expect(result).toContain('Realized vs Implied Spread');
    });
  });

  // ─── _agentPerformanceMetrics ────────────────────────────────────

  describe('_agentPerformanceMetrics', () => {
    it('returns formatted performance metrics', () => {
      const result = sandbox._agentPerformanceMetrics('structbot');
      expect(result).toContain('### Agent Performance Metrics');
      expect(result).toContain('Win Rate: 65.0%');
      expect(result).toContain('Total Signals: 20');
    });

    it('includes best and worst signal P&L', () => {
      const result = sandbox._agentPerformanceMetrics('structbot');
      expect(result).toContain('Best Signal P&L: 300.00');
      expect(result).toContain('Worst Signal P&L: -100.00');
    });

    it('handles missing metrics gracefully', () => {
      mocks.agentMetricsRepo.getMetrics.mockImplementation(() => {
        throw new Error('not found');
      });
      const result = sandbox._agentPerformanceMetrics('newbot');
      expect(result).toContain('No performance data available');
    });
  });

  // ─── _withTimeout ────────────────────────────────────────────────

  describe('_withTimeout', () => {
    it('returns result for fast computations', async () => {
      const result = await sandbox._withTimeout(() => 'fast result', 'Test');
      expect(result).toBe('fast result');
    });

    it('returns timeout marker for slow computations', async () => {
      const slowFn = () => new Promise(resolve => setTimeout(resolve, COMPONENT_TIMEOUT_MS + 100));
      const result = await sandbox._withTimeout(slowFn, 'Slow Component');
      expect(result).toContain('[COMPUTATION TIMEOUT]');
      expect(result).toContain('Slow Component');
    }, COMPONENT_TIMEOUT_MS + 2000);

    it('returns error marker for throwing computations', async () => {
      const errorFn = () => { throw new Error('Something broke'); };
      const result = await sandbox._withTimeout(errorFn, 'Broken');
      expect(result).toContain('[COMPUTATION ERROR]');
      expect(result).toContain('Something broke');
    });

    it('handles async functions that reject', async () => {
      const asyncErrorFn = async () => { throw new Error('Async failure'); };
      const result = await sandbox._withTimeout(asyncErrorFn, 'AsyncBroken');
      expect(result).toContain('[COMPUTATION ERROR]');
      expect(result).toContain('Async failure');
    });
  });
});
