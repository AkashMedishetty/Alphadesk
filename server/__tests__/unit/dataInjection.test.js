import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DataInjectionService, AGENT_ROLES, formatINR, formatPct, formatNum } from '../../services/dataInjection.js';

/** Create mock market data */
function createMockMarketData() {
  return {
    'NIFTY 50': { price: 22500, change: 0.75, prevClose: 22332, timestamp: '2024-01-15T09:30:00Z' },
    'BANK NIFTY': { price: 48200, change: -0.32, prevClose: 48355, timestamp: '2024-01-15T09:30:00Z' },
    'SENSEX': { price: 74100, change: 0.55, prevClose: 73694, timestamp: '2024-01-15T09:30:00Z' },
    'INDIA VIX': { price: 13.5, change: -2.1, prevClose: 13.79, timestamp: '2024-01-15T09:30:00Z' },
    'USD/INR': { price: 83.12, change: 0.05, prevClose: 83.08, timestamp: '2024-01-15T09:30:00Z' },
  };
}

/** Create mock options chain */
function createMockOptionsChain() {
  const strikes = [];
  for (let i = 0; i < 20; i++) {
    const strike = 22000 + i * 50;
    strikes.push({
      strike,
      ceOI: 100000 - i * 4000,
      ceVolume: 50000 - i * 2000,
      ceIV: 12 + i * 0.5,
      ceLTP: Math.max(1, 500 - i * 25),
      peOI: 20000 + i * 5000,
      peVolume: 10000 + i * 2500,
      peIV: 11 + i * 0.4,
      peLTP: Math.max(1, i * 25),
    });
  }
  return { strikes, timestamp: '2024-01-15T09:30:00Z' };
}

/** Create mock FII/DII data */
function createMockFiiDii() {
  return {
    fii: { cash: -1250, fo: 3400 },
    dii: { cash: 1800, fo: -500 },
    trend: [],
  };
}

/** Create mock dependencies */
function createMockDeps() {
  return {
    marketDataService: { getLiveIndices: vi.fn() },
    webSearchService: { search: vi.fn() },
    technicalIndicators: {
      computeEMA: vi.fn((closes, period) => {
        if (!closes || closes.length < period) return null;
        return closes[closes.length - 1]; // simplified mock
      }),
    },
    priceSeriesStore: {
      getCandles: vi.fn((symbol, interval, count) => {
        const candles = [];
        for (let i = 0; i < Math.min(count, 20); i++) {
          candles.push({
            symbol,
            interval,
            open: 22000 + i * 10,
            high: 22050 + i * 10,
            low: 21980 + i * 10,
            close: 22030 + i * 10,
            volume: 1000 + i * 100,
            timestamp: `2024-01-15T09:${String(15 + i).padStart(2, '0')}:00Z`,
          });
        }
        return candles;
      }),
    },
    signalRepo: {
      findByUser: vi.fn().mockReturnValue({
        items: [
          { direction: 'BULL', instrument: 'NIFTY 22500 CE', entry: 150, exitPrice: 200, pnl: 2500, status: 'WIN' },
          { direction: 'BEAR', instrument: 'NIFTY 22400 PE', entry: 120, exitPrice: 80, pnl: -2000, status: 'LOSS' },
          { direction: 'BULL', instrument: 'BANKNIFTY 48200 CE', entry: 300, exitPrice: null, pnl: null, status: 'ACTIVE' },
        ],
        total: 3,
        page: 1,
        pageSize: 5,
      }),
    },
    tradeRepo: {},
    agentPerformanceRepo: { findByAgent: vi.fn().mockReturnValue([]) },
    agentMetricsRepo: {
      getMetrics: vi.fn().mockReturnValue({ performanceWeight: 1.2, winRate: 0.65, totalSignals: 25, rewardScore: 0.72 }),
      getLeaderboard: vi.fn().mockReturnValue([
        { agentId: 'claude', winRate: 0.65, totalSignals: 25, rewardScore: 0.72 },
        { agentId: 'gpt4o', winRate: 0.58, totalSignals: 20, rewardScore: 0.61 },
      ]),
    },
  };
}

describe('DataInjectionService', () => {
  let service;
  let deps;

  beforeEach(() => {
    deps = createMockDeps();
    service = new DataInjectionService(deps);
  });

  describe('buildAugmentedPrompt', () => {
    it('should return a string containing the user prompt', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'What is the market outlook?', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('What is the market outlook?');
      expect(result).toContain('═══ USER QUERY ═══');
    });

    it('should include market data block', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('═══ MARKET DATA ═══');
      expect(result).toContain('NIFTY 50');
      expect(result).toContain('BANK NIFTY');
      expect(result).toContain('INDIA VIX');
    });

    it('should include agent data package section', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('═══ AGENT DATA PACKAGE (StructBot) ═══');
    });

    it('should include recent signals section', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('═══ RECENT SIGNALS ═══');
      expect(result).toContain('BULL');
      expect(result).toContain('WIN');
    });

    it('should handle missing market data gracefully', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test', {});

      expect(result).toContain('[DATA UNAVAILABLE]');
      expect(result).toContain('test');
    });

    it('should handle null context gracefully', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test');

      expect(result).toContain('[DATA UNAVAILABLE]');
      expect(result).not.toContain('undefined');
    });

    it('should not throw when signalRepo fails', async () => {
      deps.signalRepo.findByUser.mockImplementation(() => { throw new Error('DB error'); });
      service = new DataInjectionService(deps);

      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
      });

      expect(result).toContain('═══ RECENT SIGNALS ═══');
      expect(result).toContain('[DATA UNAVAILABLE]');
    });
  });

  describe('agent-specific packages', () => {
    it('should build StructBot package with candles and EMAs', async () => {
      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('StructBot');
      expect(result).toContain('15-Minute Candles');
      expect(result).toContain('EMA Values');
      expect(result).toContain('Support/Resistance');
    });

    it('should build QuantBot package with options chain', async () => {
      const result = await service.buildAugmentedPrompt('gpt4o', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('QuantBot');
      expect(result).toContain('Full Options Chain');
      expect(result).toContain('Max Pain');
      expect(result).toContain('PCR (OI)');
    });

    it('should build MacroBot package with global markets', async () => {
      const webData = {
        globalMarkets: {
          sp500: { price: 5100, change: 0.3 },
          dxy: { price: 104.2, change: -0.1 },
          us10y: { value: 4.25, change: 0.02 },
          crude: { price: 78.5, change: 1.2 },
          gold: { price: 2050, change: -0.5 },
        },
        sgxNifty: { price: 22520, change: 0.1 },
      };

      const result = await service.buildAugmentedPrompt('gemini', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
        webData,
      });

      expect(result).toContain('MacroBot');
      expect(result).toContain('Global Markets');
      expect(result).toContain('S&P 500');
      expect(result).toContain('USD/INR');
      expect(result).toContain('SGX Nifty');
    });

    it('should build ContrarianBot package with OI positioning', async () => {
      const result = await service.buildAugmentedPrompt('grok', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('ContrarianBot');
      expect(result).toContain('OI Positioning');
      expect(result).toContain('Max CE OI');
      expect(result).toContain('Max PE OI');
      expect(result).toContain('Sentiment Indicators');
    });

    it('should build SynthBot package with agent biases', async () => {
      const result = await service.buildAugmentedPrompt('perplexity', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
        llmResults: {
          claude: { bias: 'BULL', confidence: 72 },
          gpt4o: { bias: 'BEAR', confidence: 65 },
        },
        algoResults: {
          momentum: { bias: 'BULL', confidence: 80 },
        },
      });

      expect(result).toContain('SynthBot');
      expect(result).toContain('Agent Biases');
      expect(result).toContain('BULL');
      expect(result).toContain('72');
      expect(result).toContain('Historical Accuracy');
    });
  });

  describe('_computePreValues', () => {
    it('should compute PCR by OI correctly', () => {
      const strikes = [
        { strike: 22000, ceOI: 100000, peOI: 80000, ceVolume: 50000, peVolume: 40000, ceIV: 12, peIV: 11, ceLTP: 100, peLTP: 50 },
        { strike: 22100, ceOI: 50000, peOI: 120000, ceVolume: 25000, peVolume: 60000, ceIV: 13, peIV: 12, ceLTP: 80, peLTP: 70 },
      ];

      const result = service._computePreValues(strikes, createMockMarketData());

      // PCR OI = totalPeOI / totalCeOI = 200000 / 150000
      expect(result.pcrOI).toBeCloseTo(200000 / 150000, 4);
      // PCR Volume = totalPeVol / totalCeVol = 100000 / 75000
      expect(result.pcrVolume).toBeCloseTo(100000 / 75000, 4);
    });

    it('should return null PCR when CE OI is zero', () => {
      const strikes = [
        { strike: 22000, ceOI: 0, peOI: 80000, ceVolume: 0, peVolume: 40000, ceIV: 12, peIV: 11, ceLTP: 0, peLTP: 50 },
      ];

      const result = service._computePreValues(strikes, createMockMarketData());
      expect(result.pcrOI).toBeNull();
      expect(result.pcrVolume).toBeNull();
    });

    it('should compute max pain strike', () => {
      const strikes = [
        { strike: 22000, ceOI: 100000, peOI: 20000, ceVolume: 0, peVolume: 0, ceIV: 12, peIV: 11, ceLTP: 0, peLTP: 0 },
        { strike: 22100, ceOI: 50000, peOI: 50000, ceVolume: 0, peVolume: 0, ceIV: 12, peIV: 11, ceLTP: 0, peLTP: 0 },
        { strike: 22200, ceOI: 20000, peOI: 100000, ceVolume: 0, peVolume: 0, ceIV: 12, peIV: 11, ceLTP: 0, peLTP: 0 },
      ];

      const result = service._computePreValues(strikes, createMockMarketData());
      expect(typeof result.maxPain).toBe('number');
    });
  });

  describe('_computeSupportResistance', () => {
    it('should find swing highs as resistance and swing lows as support', () => {
      // Create candles with clear swing points
      const candles = [];
      const prices = [100, 105, 110, 108, 106, 104, 100, 98, 96, 98, 100, 103, 107, 112, 115, 113, 110, 108, 106, 104, 102, 100, 98, 96, 94];
      for (let i = 0; i < prices.length; i++) {
        candles.push({
          open: prices[i] - 1,
          high: prices[i] + 2,
          low: prices[i] - 2,
          close: prices[i],
          volume: 100,
          timestamp: `2024-01-15T09:${String(i).padStart(2, '0')}:00Z`,
        });
      }

      const result = service._computeSupportResistance(candles);
      expect(result).toHaveProperty('support');
      expect(result).toHaveProperty('resistance');
      expect(Array.isArray(result.support)).toBe(true);
      expect(Array.isArray(result.resistance)).toBe(true);
    });

    it('should return empty arrays for insufficient data', () => {
      const result = service._computeSupportResistance([]);
      expect(result.support).toEqual([]);
      expect(result.resistance).toEqual([]);
    });
  });

  describe('_buildMarketDataBlock', () => {
    it('should format indices table correctly', () => {
      const block = service._buildMarketDataBlock(
        createMockMarketData(),
        createMockOptionsChain(),
        createMockFiiDii()
      );

      expect(block).toContain('Live Indices');
      expect(block).toContain('NIFTY 50');
      expect(block).toContain('₹');
      expect(block).toContain('Options Chain Summary');
      expect(block).toContain('FII/DII Flows');
      expect(block).toContain('VIX Analysis');
      expect(block).toContain('Pre-Computed Values');
    });

    it('should show [DATA UNAVAILABLE] for null market data', () => {
      const block = service._buildMarketDataBlock(null, null, null);

      expect(block).toContain('[DATA UNAVAILABLE]');
    });

    it('should show VIX trend direction', () => {
      const marketData = createMockMarketData();
      const block = service._buildMarketDataBlock(marketData, createMockOptionsChain(), createMockFiiDii());

      // VIX change is -2.1, so trend should be falling
      expect(block).toContain('↓ Falling');
    });
  });

  describe('_getAgentWeight', () => {
    it('should return weight from metrics repo', () => {
      const weight = service._getAgentWeight('claude');
      expect(weight).toBe(1.2);
    });

    it('should return 1.0 when metrics repo throws', () => {
      deps.agentMetricsRepo.getMetrics.mockImplementation(() => { throw new Error('Not found'); });
      service = new DataInjectionService(deps);

      const weight = service._getAgentWeight('unknown');
      expect(weight).toBe(1.0);
    });
  });

  describe('graceful degradation', () => {
    it('should not throw when priceSeriesStore is null', async () => {
      deps.priceSeriesStore = null;
      service = new DataInjectionService(deps);

      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('[DATA UNAVAILABLE]');
      expect(result).toContain('test');
    });

    it('should not throw when technicalIndicators is null', async () => {
      deps.technicalIndicators = null;
      service = new DataInjectionService(deps);

      const result = await service.buildAugmentedPrompt('claude', 'test', {
        marketData: createMockMarketData(),
        optionsChain: createMockOptionsChain(),
        fiiDii: createMockFiiDii(),
      });

      expect(result).toContain('test');
    });

    it('should not throw when agentMetricsRepo is null', async () => {
      deps.agentMetricsRepo = null;
      service = new DataInjectionService(deps);

      const result = await service.buildAugmentedPrompt('perplexity', 'test', {
        marketData: createMockMarketData(),
        llmResults: { claude: { bias: 'BULL', confidence: 70 } },
      });

      expect(result).toContain('test');
    });
  });
});

describe('Utility functions', () => {
  describe('formatINR', () => {
    it('should format numbers with ₹ and Indian locale', () => {
      expect(formatINR(22500)).toContain('₹');
      expect(formatINR(22500)).toContain('22');
    });

    it('should return [DATA UNAVAILABLE] for null/NaN', () => {
      expect(formatINR(null)).toBe('[DATA UNAVAILABLE]');
      expect(formatINR(undefined)).toBe('[DATA UNAVAILABLE]');
      expect(formatINR(NaN)).toBe('[DATA UNAVAILABLE]');
    });
  });

  describe('formatPct', () => {
    it('should format positive percentages with + sign', () => {
      expect(formatPct(1.5)).toBe('+1.50%');
    });

    it('should format negative percentages with - sign', () => {
      expect(formatPct(-2.3)).toBe('-2.30%');
    });

    it('should return [DATA UNAVAILABLE] for null', () => {
      expect(formatPct(null)).toBe('[DATA UNAVAILABLE]');
    });
  });

  describe('formatNum', () => {
    it('should format numbers with specified decimals', () => {
      expect(formatNum(3.14159, 2)).toBe('3.14');
      expect(formatNum(100, 0)).toBe('100');
    });

    it('should return [DATA UNAVAILABLE] for null', () => {
      expect(formatNum(null)).toBe('[DATA UNAVAILABLE]');
    });
  });
});
