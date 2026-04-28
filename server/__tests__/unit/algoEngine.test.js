import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  AlgoEngine,
  computeThreshold,
  computeMomentum,
  computeMeanReversion,
  computeOIWatch,
  computePCR,
  computeVIX,
  computeIVCrush,
} from '../../services/algoEngine.js';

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

/** Build market data with NIFTY and VIX. */
function makeMarketData({ niftyPrice = 23000, niftyPrevClose = 22900, vix = 15 } = {}) {
  return {
    'NIFTY 50': {
      price: niftyPrice,
      change: niftyPrevClose !== 0 ? ((niftyPrice - niftyPrevClose) / niftyPrevClose) * 100 : 0,
      prevClose: niftyPrevClose,
      timestamp: new Date().toISOString(),
    },
    'INDIA VIX': {
      price: vix,
      change: 0,
      prevClose: vix,
      timestamp: new Date().toISOString(),
    },
  };
}

/** Build an options chain with configurable PE/CE OI and IV. */
function makeOptionsChain({ peOI = 50000, ceOI = 50000, ceIV = 15, peIV = 15, strikeCount = 5, atmStrike = 23000 } = {}) {
  const strikes = [];
  for (let i = 0; i < strikeCount; i++) {
    const strike = atmStrike - (strikeCount - 1) * 50 + i * 100;
    strikes.push({
      strike,
      ceOI: ceOI,
      ceVolume: 1000,
      ceIV: ceIV,
      ceLTP: 100,
      peOI: peOI,
      peVolume: 1000,
      peIV: peIV,
      peLTP: 100,
    });
  }
  return { strikes, timestamp: new Date().toISOString() };
}

/** Build real indicators object. */
function makeRealIndicators({
  ema9 = 23100,
  ema21 = 23050,
  ema50 = 22950,
  rsi14 = 55,
  macd = { macd: 10, signal: 5, histogram: 5 },
  bollingerBands = { upper: 23300, middle: 23000, lower: 22700 },
} = {}) {
  return { ema9, ema21, ema50, rsi14, macd, bollingerBands };
}

/** Build a mock priceSeriesStore that returns candles. */
function makePriceSeriesStore(candleCount = 200, basePrice = 23000) {
  const candles = [];
  for (let i = 0; i < candleCount; i++) {
    candles.push({
      close: basePrice + (i - candleCount / 2) * 0.5,
      open: basePrice + (i - candleCount / 2) * 0.5 - 1,
      high: basePrice + (i - candleCount / 2) * 0.5 + 2,
      low: basePrice + (i - candleCount / 2) * 0.5 - 2,
      volume: 1000,
      timestamp: new Date(Date.now() - (candleCount - i) * 15 * 60000).toISOString(),
    });
  }
  return {
    getCandles: vi.fn().mockReturnValue(candles),
  };
}

/** Build a mock technicalIndicators module. */
function makeTechnicalIndicators(indicators) {
  return {
    computeAllIndicators: vi.fn().mockReturnValue(indicators),
  };
}

// ─── computeThreshold ────────────────────────────────────────

describe('computeThreshold', () => {
  it('returns 0.10 at sensitivity=1', () => {
    expect(computeThreshold(1)).toBeCloseTo(0.10, 5);
  });

  it('returns 0.80 at sensitivity=10', () => {
    expect(computeThreshold(10)).toBeCloseTo(0.80, 5);
  });

  it('returns ~0.4778 at sensitivity=5 (midpoint)', () => {
    const expected = 0.10 + (5 - 1) * 0.70 / 9;
    expect(computeThreshold(5)).toBeCloseTo(expected, 5);
  });

  it('scales linearly between 1 and 10', () => {
    const t1 = computeThreshold(1);
    const t10 = computeThreshold(10);
    const t5 = computeThreshold(5);
    expect(t5).toBeGreaterThan(t1);
    expect(t5).toBeLessThan(t10);
    const expectedDiff = (4 / 9) * (t10 - t1);
    expect(t5 - t1).toBeCloseTo(expectedDiff, 5);
  });

  it('clamps values below 1 to sensitivity=1', () => {
    expect(computeThreshold(0)).toBeCloseTo(0.10, 5);
    expect(computeThreshold(-5)).toBeCloseTo(0.10, 5);
  });

  it('clamps values above 10 to sensitivity=10', () => {
    expect(computeThreshold(11)).toBeCloseTo(0.80, 5);
    expect(computeThreshold(100)).toBeCloseTo(0.80, 5);
  });
});

// ─── AlgoEngine class ────────────────────────────────────────

describe('AlgoEngine', () => {
  let engine;

  beforeEach(() => {
    engine = new AlgoEngine();
  });

  it('returns signals for all 6 agents', () => {
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    expect(Object.keys(result)).toEqual(
      expect.arrayContaining(['momentum', 'meanrev', 'oiwatch', 'pcr', 'vix', 'ivcrush'])
    );
    expect(Object.keys(result)).toHaveLength(6);
  });

  it('each agent output has the required shape including dataSource', () => {
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    for (const [agentId, signal] of Object.entries(result)) {
      expect(signal).toHaveProperty('bias');
      expect(['BULL', 'BEAR', 'NEUTRAL']).toContain(signal.bias);
      expect(signal).toHaveProperty('strength');
      expect(['strong', 'moderate', 'weak']).toContain(signal.strength);
      expect(signal).toHaveProperty('confidence');
      expect(typeof signal.confidence).toBe('number');
      expect(signal).toHaveProperty('reason');
      expect(typeof signal.reason).toBe('string');
      expect(signal).toHaveProperty('metrics');
      expect(typeof signal.metrics).toBe('object');
      expect(signal).toHaveProperty('sensitivityApplied');
      expect(typeof signal.sensitivityApplied).toBe('number');
      expect(signal).toHaveProperty('dataSource');
      expect(['real', 'synthetic']).toContain(signal.dataSource);
    }
  });

  it('uses default sensitivity of 5 when not provided', () => {
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain);

    for (const signal of Object.values(result)) {
      expect(signal.sensitivityApplied).toBe(5);
    }
  });

  it('passes custom sensitivity to each agent', () => {
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const sensitivities = {
      momentum: 1,
      meanrev: 3,
      oiwatch: 7,
      pcr: 10,
      vix: 2,
      ivcrush: 8,
    };
    const result = engine.computeSignals(marketData, optionsChain, sensitivities);

    expect(result.momentum.sensitivityApplied).toBe(1);
    expect(result.meanrev.sensitivityApplied).toBe(3);
    expect(result.oiwatch.sensitivityApplied).toBe(7);
    expect(result.pcr.sensitivityApplied).toBe(10);
    expect(result.vix.sensitivityApplied).toBe(2);
    expect(result.ivcrush.sensitivityApplied).toBe(8);
  });

  it('returns NEUTRAL for all agents when market data is null', () => {
    const result = engine.computeSignals(null, null, {});

    for (const signal of Object.values(result)) {
      expect(signal.bias).toBe('NEUTRAL');
      expect(signal.confidence).toBe(0);
    }
  });

  it('uses synthetic dataSource when no dependencies provided', () => {
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    // Without priceSeriesStore/technicalIndicators, all should be synthetic
    for (const signal of Object.values(result)) {
      expect(signal.dataSource).toBe('synthetic');
    }
  });
});

// ─── AlgoEngine with real indicators ─────────────────────────

describe('AlgoEngine with real indicators', () => {
  it('uses real indicators when priceSeriesStore has sufficient data', () => {
    const indicators = makeRealIndicators({
      ema9: 23200,
      ema21: 23100,
      ema50: 23000,
      rsi14: 65,
    });
    const priceSeriesStore = makePriceSeriesStore(200);
    const technicalIndicators = makeTechnicalIndicators(indicators);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    // momentum and meanrev should use real data
    expect(result.momentum.dataSource).toBe('real');
    expect(result.meanrev.dataSource).toBe('real');
    // other agents still use synthetic (they don't use price series indicators)
    expect(result.oiwatch.dataSource).toBe('synthetic');
    expect(result.pcr.dataSource).toBe('synthetic');
    expect(result.vix.dataSource).toBe('synthetic');
    expect(result.ivcrush.dataSource).toBe('synthetic');
  });

  it('falls back to synthetic when priceSeriesStore has insufficient data', () => {
    const priceSeriesStore = {
      getCandles: vi.fn().mockReturnValue([]), // No candles
    };
    const technicalIndicators = makeTechnicalIndicators(null);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    expect(result.momentum.dataSource).toBe('synthetic');
    expect(result.meanrev.dataSource).toBe('synthetic');
  });

  it('falls back to synthetic when priceSeriesStore throws', () => {
    const priceSeriesStore = {
      getCandles: vi.fn().mockImplementation(() => { throw new Error('DB error'); }),
    };
    const technicalIndicators = makeTechnicalIndicators(null);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    expect(result.momentum.dataSource).toBe('synthetic');
    expect(result.meanrev.dataSource).toBe('synthetic');
  });

  it('falls back to synthetic when indicators return null EMAs', () => {
    const indicators = makeRealIndicators({
      ema9: null,
      ema21: null,
      ema50: null,
      rsi14: null,
    });
    const priceSeriesStore = makePriceSeriesStore(200);
    const technicalIndicators = makeTechnicalIndicators(indicators);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    expect(result.momentum.dataSource).toBe('synthetic');
    expect(result.meanrev.dataSource).toBe('synthetic');
  });

  it('requires at least 50 candles to use real indicators', () => {
    const indicators = makeRealIndicators();
    const priceSeriesStore = {
      getCandles: vi.fn().mockReturnValue(new Array(49).fill({ close: 23000 })),
    };
    const technicalIndicators = makeTechnicalIndicators(indicators);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    const marketData = makeMarketData();
    const optionsChain = makeOptionsChain();
    const result = engine.computeSignals(marketData, optionsChain, {});

    // Should NOT call computeAllIndicators since < 50 candles
    expect(technicalIndicators.computeAllIndicators).not.toHaveBeenCalled();
    expect(result.momentum.dataSource).toBe('synthetic');
  });

  it('calls getCandles with correct params', () => {
    const indicators = makeRealIndicators();
    const priceSeriesStore = makePriceSeriesStore(200);
    const technicalIndicators = makeTechnicalIndicators(indicators);

    const engine = new AlgoEngine({ priceSeriesStore, technicalIndicators });
    engine.computeSignals(makeMarketData(), makeOptionsChain(), {});

    expect(priceSeriesStore.getCandles).toHaveBeenCalledWith('NIFTY', '15m', 200);
  });
});

// ─── MomentumBot ─────────────────────────────────────────────

describe('MomentumBot (computeMomentum)', () => {
  it('returns NEUTRAL when no market data (synthetic path)', () => {
    const result = computeMomentum(null, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
    expect(result.sensitivityApplied).toBe(5);
    expect(result.dataSource).toBe('synthetic');
  });

  it('returns BULL when price is significantly above prevClose (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23500, niftyPrevClose: 23000 });
    const result = computeMomentum(marketData, 1);
    expect(result.bias).toBe('BULL');
    expect(result.sensitivityApplied).toBe(1);
    expect(result.dataSource).toBe('synthetic');
    expect(result.reason).toContain('[SYNTHETIC]');
  });

  it('returns BEAR when price is significantly below prevClose (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 22500, niftyPrevClose: 23000 });
    const result = computeMomentum(marketData, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.sensitivityApplied).toBe(1);
    expect(result.dataSource).toBe('synthetic');
  });

  it('returns NEUTRAL for small price changes at high sensitivity (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23010, niftyPrevClose: 23000 });
    const result = computeMomentum(marketData, 10);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.sensitivityApplied).toBe(10);
    expect(result.dataSource).toBe('synthetic');
  });

  it('includes EMA metrics in response (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23200, niftyPrevClose: 23000 });
    const result = computeMomentum(marketData, 5);
    expect(result.metrics).toHaveProperty('ema9');
    expect(result.metrics).toHaveProperty('ema21');
    expect(result.metrics).toHaveProperty('ema50');
    expect(result.metrics).toHaveProperty('alignmentScore');
  });

  // Real indicator tests
  it('uses real indicators when provided with bullish alignment', () => {
    const indicators = makeRealIndicators({
      ema9: 23200,
      ema21: 23100,
      ema50: 23000,
      macd: { macd: 15, signal: 10, histogram: 5 },
    });
    const result = computeMomentum(null, 1, indicators);
    expect(result.bias).toBe('BULL');
    expect(result.dataSource).toBe('real');
    expect(result.reason).not.toContain('[SYNTHETIC]');
    expect(result.metrics.ema9).toBe(23200);
    expect(result.metrics.ema21).toBe(23100);
    expect(result.metrics.ema50).toBe(23000);
  });

  it('uses real indicators when provided with bearish alignment', () => {
    const indicators = makeRealIndicators({
      ema9: 22800,
      ema21: 22900,
      ema50: 23000,
      macd: { macd: -15, signal: -10, histogram: -5 },
    });
    const result = computeMomentum(null, 1, indicators);
    expect(result.bias).toBe('BEAR');
    expect(result.dataSource).toBe('real');
  });

  it('includes MACD histogram in metrics when real indicators used', () => {
    const indicators = makeRealIndicators({
      ema9: 23200,
      ema21: 23100,
      ema50: 23000,
      macd: { macd: 15, signal: 10, histogram: 5 },
    });
    const result = computeMomentum(null, 1, indicators);
    expect(result.metrics).toHaveProperty('macdHistogram');
    expect(result.dataSource).toBe('real');
  });

  it('returns NEUTRAL with real indicators when alignment is weak', () => {
    const indicators = makeRealIndicators({
      ema9: 23001,
      ema21: 23000,
      ema50: 22999,
      macd: { macd: 0.1, signal: 0.05, histogram: 0.05 },
    });
    const result = computeMomentum(null, 10, indicators); // strictest sensitivity
    expect(result.bias).toBe('NEUTRAL');
    expect(result.dataSource).toBe('real');
  });

  it('falls back to synthetic when indicators have null EMAs', () => {
    const indicators = { ema9: null, ema21: null, ema50: null, rsi14: 50, macd: null, bollingerBands: null };
    const marketData = makeMarketData({ niftyPrice: 23500, niftyPrevClose: 23000 });
    const result = computeMomentum(marketData, 1, indicators);
    expect(result.dataSource).toBe('synthetic');
    expect(result.reason).toContain('[SYNTHETIC]');
  });
});

// ─── MeanRevBot ──────────────────────────────────────────────

describe('MeanRevBot (computeMeanReversion)', () => {
  it('returns NEUTRAL when no market data (synthetic path)', () => {
    const result = computeMeanReversion(null, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
    expect(result.sensitivityApplied).toBe(5);
    expect(result.dataSource).toBe('synthetic');
  });

  it('returns BULL (oversold) when price drops significantly (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 22500, niftyPrevClose: 23000 });
    const result = computeMeanReversion(marketData, 1);
    expect(result.bias).toBe('BULL');
    expect(result.sensitivityApplied).toBe(1);
    expect(result.dataSource).toBe('synthetic');
    expect(result.reason).toContain('[SYNTHETIC]');
  });

  it('returns BEAR (overbought) when price rises significantly (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23500, niftyPrevClose: 23000 });
    const result = computeMeanReversion(marketData, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.sensitivityApplied).toBe(1);
    expect(result.dataSource).toBe('synthetic');
  });

  it('returns NEUTRAL for small price changes (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23010, niftyPrevClose: 23000 });
    const result = computeMeanReversion(marketData, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.dataSource).toBe('synthetic');
  });

  it('includes RSI metric (synthetic)', () => {
    const marketData = makeMarketData({ niftyPrice: 23200, niftyPrevClose: 23000 });
    const result = computeMeanReversion(marketData, 5);
    expect(result.metrics).toHaveProperty('rsi');
    expect(result.metrics.rsi).toBeGreaterThanOrEqual(0);
    expect(result.metrics.rsi).toBeLessThanOrEqual(100);
  });

  // Real indicator tests
  it('uses real RSI when provided — oversold', () => {
    const indicators = makeRealIndicators({
      rsi14: 25,
      bollingerBands: { upper: 23300, middle: 23000, lower: 22700 },
    });
    const marketData = makeMarketData({ niftyPrice: 22750 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.bias).toBe('BULL');
    expect(result.dataSource).toBe('real');
    expect(result.reason).not.toContain('[SYNTHETIC]');
    expect(result.metrics.rsi).toBe(25);
  });

  it('uses real RSI when provided — overbought', () => {
    const indicators = makeRealIndicators({
      rsi14: 78,
      bollingerBands: { upper: 23300, middle: 23000, lower: 22700 },
    });
    const marketData = makeMarketData({ niftyPrice: 23250 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.bias).toBe('BEAR');
    expect(result.dataSource).toBe('real');
    expect(result.metrics.rsi).toBe(78);
  });

  it('includes Bollinger Band metrics when real indicators used', () => {
    const indicators = makeRealIndicators({
      rsi14: 30,
      bollingerBands: { upper: 23300, middle: 23000, lower: 22700 },
    });
    const marketData = makeMarketData({ niftyPrice: 22720 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.metrics).toHaveProperty('bollingerUpper');
    expect(result.metrics).toHaveProperty('bollingerMiddle');
    expect(result.metrics).toHaveProperty('bollingerLower');
    expect(result.metrics).toHaveProperty('bollingerPosition');
    expect(result.dataSource).toBe('real');
  });

  it('mentions Bollinger Band in reason when price near lower band', () => {
    const indicators = makeRealIndicators({
      rsi14: 25,
      bollingerBands: { upper: 23300, middle: 23000, lower: 22700 },
    });
    const marketData = makeMarketData({ niftyPrice: 22710 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.reason).toContain('lower Bollinger Band');
  });

  it('mentions Bollinger Band in reason when price near upper band', () => {
    const indicators = makeRealIndicators({
      rsi14: 78,
      bollingerBands: { upper: 23300, middle: 23000, lower: 22700 },
    });
    const marketData = makeMarketData({ niftyPrice: 23280 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.reason).toContain('upper Bollinger Band');
  });

  it('returns NEUTRAL with real RSI near 50', () => {
    const indicators = makeRealIndicators({ rsi14: 52 });
    const result = computeMeanReversion(null, 5, indicators);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.dataSource).toBe('real');
  });

  it('falls back to synthetic when indicators have null RSI', () => {
    const indicators = { ema9: 23000, ema21: 23000, ema50: 23000, rsi14: null, macd: null, bollingerBands: null };
    const marketData = makeMarketData({ niftyPrice: 23500, niftyPrevClose: 23000 });
    const result = computeMeanReversion(marketData, 1, indicators);
    expect(result.dataSource).toBe('synthetic');
    expect(result.reason).toContain('[SYNTHETIC]');
  });
});

// ─── OIWatchBot ──────────────────────────────────────────────

describe('OIWatchBot (computeOIWatch)', () => {
  it('returns NEUTRAL when no options chain', () => {
    const result = computeOIWatch(null, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
    expect(result.sensitivityApplied).toBe(5);
    expect(result.dataSource).toBe('synthetic');
  });

  it('returns NEUTRAL when options chain has empty strikes', () => {
    const result = computeOIWatch({ strikes: [] }, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
  });

  it('returns BULL when PE OI significantly exceeds CE OI', () => {
    const chain = makeOptionsChain({ peOI: 100000, ceOI: 30000 });
    const result = computeOIWatch(chain, 1);
    expect(result.bias).toBe('BULL');
    expect(result.metrics.peceRatio).toBeGreaterThan(1);
  });

  it('returns BEAR when CE OI significantly exceeds PE OI', () => {
    const chain = makeOptionsChain({ peOI: 30000, ceOI: 100000 });
    const result = computeOIWatch(chain, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.metrics.peceRatio).toBeLessThan(1);
  });

  it('returns NEUTRAL when PE and CE OI are balanced', () => {
    const chain = makeOptionsChain({ peOI: 50000, ceOI: 50000 });
    const result = computeOIWatch(chain, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.metrics.peceRatio).toBeCloseTo(1.0, 1);
  });

  it('higher sensitivity requires larger OI imbalance for directional bias', () => {
    const chain = makeOptionsChain({ peOI: 65000, ceOI: 50000 });
    const resultLow = computeOIWatch(chain, 1);
    const resultHigh = computeOIWatch(chain, 10);

    if (resultLow.bias !== 'NEUTRAL') {
      expect(resultHigh.confidence).toBeLessThanOrEqual(resultLow.confidence);
    }
  });
});

// ─── PCRBot ──────────────────────────────────────────────────

describe('PCRBot (computePCR)', () => {
  it('returns NEUTRAL when no options chain', () => {
    const result = computePCR(null, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
  });

  it('returns BULL when PCR is high (put writing dominance)', () => {
    const chain = makeOptionsChain({ peOI: 120000, ceOI: 50000 });
    const result = computePCR(chain, 1);
    expect(result.bias).toBe('BULL');
    expect(result.metrics.pcr).toBeGreaterThan(1);
  });

  it('returns BEAR when PCR is low (call writing dominance)', () => {
    const chain = makeOptionsChain({ peOI: 30000, ceOI: 100000 });
    const result = computePCR(chain, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.metrics.pcr).toBeLessThan(1);
  });

  it('returns NEUTRAL when PCR is near 1.0', () => {
    const chain = makeOptionsChain({ peOI: 50000, ceOI: 50000 });
    const result = computePCR(chain, 5);
    expect(result.bias).toBe('NEUTRAL');
  });

  it('includes sensitivityApplied in response', () => {
    const chain = makeOptionsChain();
    const result = computePCR(chain, 7);
    expect(result.sensitivityApplied).toBe(7);
  });
});

// ─── VIXBot ──────────────────────────────────────────────────

describe('VIXBot (computeVIX)', () => {
  it('returns NEUTRAL when no VIX data', () => {
    const result = computeVIX({}, 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
  });

  it('returns BEAR when VIX is high (elevated fear)', () => {
    const marketData = makeMarketData({ vix: 30 });
    const result = computeVIX(marketData, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.sensitivityApplied).toBe(1);
  });

  it('returns BULL when VIX is low (complacency)', () => {
    const marketData = makeMarketData({ vix: 8 });
    const result = computeVIX(marketData, 1);
    expect(result.bias).toBe('BULL');
    expect(result.sensitivityApplied).toBe(1);
  });

  it('returns NEUTRAL when VIX is near 15', () => {
    const marketData = makeMarketData({ vix: 15 });
    const result = computeVIX(marketData, 5);
    expect(result.bias).toBe('NEUTRAL');
  });

  it('high sensitivity requires larger VIX deviation', () => {
    const marketData = makeMarketData({ vix: 20 });
    const resultLow = computeVIX(marketData, 1);
    const resultHigh = computeVIX(marketData, 10);

    expect(resultLow.bias).toBe('BEAR');
    expect(resultHigh.bias).toBe('NEUTRAL');
  });

  it('includes VIX metric', () => {
    const marketData = makeMarketData({ vix: 18 });
    const result = computeVIX(marketData, 5);
    expect(result.metrics).toHaveProperty('vix');
    expect(result.metrics.vix).toBeCloseTo(18, 0);
  });
});

// ─── IVCrushBot ──────────────────────────────────────────────

describe('IVCrushBot (computeIVCrush)', () => {
  it('returns NEUTRAL when no options chain', () => {
    const result = computeIVCrush(null, makeMarketData(), 5);
    expect(result.bias).toBe('NEUTRAL');
    expect(result.confidence).toBe(0);
  });

  it('returns NEUTRAL when no price data', () => {
    const chain = makeOptionsChain();
    const result = computeIVCrush(chain, {}, 5);
    expect(result.bias).toBe('NEUTRAL');
  });

  it('returns BULL when IV premium is large (IV > HV)', () => {
    const chain = makeOptionsChain({ ceIV: 30, peIV: 30 });
    const marketData = makeMarketData({ vix: 12 });
    const result = computeIVCrush(chain, marketData, 1);
    expect(result.bias).toBe('BULL');
    expect(result.sensitivityApplied).toBe(1);
  });

  it('returns BEAR when IV discount is large (IV < HV)', () => {
    const chain = makeOptionsChain({ ceIV: 8, peIV: 8 });
    const marketData = makeMarketData({ vix: 25 });
    const result = computeIVCrush(chain, marketData, 1);
    expect(result.bias).toBe('BEAR');
    expect(result.sensitivityApplied).toBe(1);
  });

  it('returns NEUTRAL when IV ≈ HV', () => {
    const chain = makeOptionsChain({ ceIV: 15, peIV: 15 });
    const marketData = makeMarketData({ vix: 15 });
    const result = computeIVCrush(chain, marketData, 5);
    expect(result.bias).toBe('NEUTRAL');
  });

  it('includes ATM IV and HV metrics', () => {
    const chain = makeOptionsChain({ ceIV: 20, peIV: 20 });
    const marketData = makeMarketData({ vix: 15 });
    const result = computeIVCrush(chain, marketData, 5);
    expect(result.metrics).toHaveProperty('atmIV');
    expect(result.metrics).toHaveProperty('hv');
    expect(result.metrics).toHaveProperty('ivPremium');
  });
});

// ─── Sensitivity scaling across agents ───────────────────────

describe('Sensitivity scaling behavior', () => {
  it('at sensitivity=1 (loosest), more agents produce directional bias', () => {
    const marketData = makeMarketData({ niftyPrice: 23200, niftyPrevClose: 23000, vix: 18 });
    const chain = makeOptionsChain({ peOI: 70000, ceOI: 50000, ceIV: 20, peIV: 20 });

    const engine = new AlgoEngine();
    const result = engine.computeSignals(marketData, chain, {
      momentum: 1, meanrev: 1, oiwatch: 1, pcr: 1, vix: 1, ivcrush: 1,
    });

    const directionalCount = Object.values(result).filter(s => s.bias !== 'NEUTRAL').length;
    expect(directionalCount).toBeGreaterThanOrEqual(1);
  });

  it('at sensitivity=10 (strictest), fewer agents produce directional bias', () => {
    const marketData = makeMarketData({ niftyPrice: 23200, niftyPrevClose: 23000, vix: 18 });
    const chain = makeOptionsChain({ peOI: 70000, ceOI: 50000, ceIV: 20, peIV: 20 });

    const engine = new AlgoEngine();
    const resultLoose = engine.computeSignals(marketData, chain, {
      momentum: 1, meanrev: 1, oiwatch: 1, pcr: 1, vix: 1, ivcrush: 1,
    });
    const resultStrict = engine.computeSignals(marketData, chain, {
      momentum: 10, meanrev: 10, oiwatch: 10, pcr: 10, vix: 10, ivcrush: 10,
    });

    const looseDirectional = Object.values(resultLoose).filter(s => s.bias !== 'NEUTRAL').length;
    const strictDirectional = Object.values(resultStrict).filter(s => s.bias !== 'NEUTRAL').length;

    expect(strictDirectional).toBeLessThanOrEqual(looseDirectional);
  });
});
