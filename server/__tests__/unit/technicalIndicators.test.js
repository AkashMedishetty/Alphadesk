import { describe, it, expect } from 'vitest';
import {
  computeEMA,
  computeRSI,
  computeMACD,
  computeBollingerBands,
  computeAllIndicators,
} from '../../services/technicalIndicators.js';

// ─── computeEMA ─────────────────────────────────────────────

describe('computeEMA', () => {
  it('returns null when closes is null or undefined', () => {
    expect(computeEMA(null, 9)).toBeNull();
    expect(computeEMA(undefined, 9)).toBeNull();
  });

  it('returns null when insufficient data (fewer than period values)', () => {
    expect(computeEMA([1, 2, 3], 5)).toBeNull();
    expect(computeEMA([], 1)).toBeNull();
  });

  it('returns null when period < 1', () => {
    expect(computeEMA([1, 2, 3], 0)).toBeNull();
    expect(computeEMA([1, 2, 3], -1)).toBeNull();
  });

  it('returns SMA when data length equals period (no EMA steps)', () => {
    // SMA of [2, 4, 6, 8, 10] = 30/5 = 6
    const closes = [2, 4, 6, 8, 10];
    expect(computeEMA(closes, 5)).toBeCloseTo(6, 10);
  });

  it('computes EMA correctly with known values (period=3)', () => {
    // closes = [10, 11, 12, 13, 14]
    // SMA(3) seed = (10+11+12)/3 = 11
    // multiplier = 2/(3+1) = 0.5
    // EMA after index 3: (13 - 11) * 0.5 + 11 = 12
    // EMA after index 4: (14 - 12) * 0.5 + 12 = 13
    const closes = [10, 11, 12, 13, 14];
    expect(computeEMA(closes, 3)).toBeCloseTo(13, 10);
  });

  it('computes EMA correctly with period=5 and 10 data points', () => {
    // closes = [22, 22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24]
    // SMA(5) seed = (22 + 22.27 + 22.19 + 22.08 + 22.17) / 5 = 110.71/5 = 22.142
    // multiplier = 2/(5+1) = 1/3 ≈ 0.333333
    // EMA[5]: (22.18 - 22.142) * 0.333333 + 22.142 = 22.154667
    // EMA[6]: (22.13 - 22.154667) * 0.333333 + 22.154667 = 22.146444
    // EMA[7]: (22.23 - 22.146444) * 0.333333 + 22.146444 = 22.174296
    // EMA[8]: (22.43 - 22.174296) * 0.333333 + 22.174296 = 22.259531
    // EMA[9]: (22.24 - 22.259531) * 0.333333 + 22.259531 = 22.253020
    const closes = [22, 22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24];
    const result = computeEMA(closes, 5);
    expect(result).toBeCloseTo(22.253, 2);
  });

  it('computes EMA(9) correctly', () => {
    // 9 identical values → SMA = that value → EMA = that value
    const closes = Array(9).fill(100);
    expect(computeEMA(closes, 9)).toBeCloseTo(100, 10);
  });

  it('EMA responds to recent price changes more than old ones', () => {
    // Flat then spike: EMA should be pulled toward the spike
    const flat = Array(20).fill(100);
    const withSpike = [...flat.slice(0, 19), 110];
    const ema = computeEMA(withSpike, 9);
    // EMA should be between 100 and 110, closer to 100
    expect(ema).toBeGreaterThan(100);
    expect(ema).toBeLessThan(110);
  });
});

// ─── computeRSI ─────────────────────────────────────────────

describe('computeRSI', () => {
  it('returns null when closes is null or undefined', () => {
    expect(computeRSI(null)).toBeNull();
    expect(computeRSI(undefined)).toBeNull();
  });

  it('returns null when insufficient data (need period+1 values)', () => {
    // Default period=14, need 15 values
    expect(computeRSI(Array(14).fill(100))).toBeNull();
    expect(computeRSI(Array(10).fill(100), 14)).toBeNull();
  });

  it('returns null when period < 1', () => {
    expect(computeRSI([1, 2, 3], 0)).toBeNull();
  });

  it('returns 100 when all changes are gains (no losses)', () => {
    // Monotonically increasing: all gains, no losses
    const closes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    expect(computeRSI(closes, 14)).toBeCloseTo(100, 5);
  });

  it('returns 0 when all changes are losses (no gains)', () => {
    // Monotonically decreasing: all losses, no gains
    const closes = [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
    expect(computeRSI(closes, 14)).toBeCloseTo(0, 5);
  });

  it('returns ~50 when gains equal losses', () => {
    // Alternating +1, -1 pattern
    const closes = [];
    let price = 100;
    closes.push(price);
    for (let i = 0; i < 14; i++) {
      price += (i % 2 === 0) ? 1 : -1;
      closes.push(price);
    }
    const rsi = computeRSI(closes, 14);
    expect(rsi).toBeGreaterThan(40);
    expect(rsi).toBeLessThan(60);
  });

  it('RSI is between 0 and 100 for arbitrary data', () => {
    const closes = [44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84,
      46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00, 46.03, 46.41, 46.22, 45.64];
    const rsi = computeRSI(closes, 14);
    expect(rsi).toBeGreaterThanOrEqual(0);
    expect(rsi).toBeLessThanOrEqual(100);
  });

  it('computes RSI with known Wilder method values', () => {
    // Classic RSI example data (Wilder's original example adapted)
    // 15 values → 14 changes → initial avgGain/avgLoss from first 14 changes
    const closes = [44, 44.34, 44.09, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84,
      46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
    const rsi = computeRSI(closes, 14);
    // With these values, RSI should be in the 60-80 range (mostly gains)
    expect(rsi).toBeGreaterThan(55);
    expect(rsi).toBeLessThan(85);
  });

  it('works with custom period', () => {
    // period=3, need 4 values
    // closes = [10, 12, 11, 13]
    // changes = [+2, -1, +2]
    // Initial (first 3 changes): avgGain = (2+0+2)/3 = 4/3, avgLoss = (0+1+0)/3 = 1/3
    // RS = (4/3) / (1/3) = 4
    // RSI = 100 - 100/(1+4) = 100 - 20 = 80
    const closes = [10, 12, 11, 13];
    expect(computeRSI(closes, 3)).toBeCloseTo(80, 5);
  });
});

// ─── computeMACD ────────────────────────────────────────────

describe('computeMACD', () => {
  it('returns null when closes is null or undefined', () => {
    expect(computeMACD(null)).toBeNull();
    expect(computeMACD(undefined)).toBeNull();
  });

  it('returns null when insufficient data (need at least 34 values)', () => {
    expect(computeMACD(Array(33).fill(100))).toBeNull();
    expect(computeMACD(Array(20).fill(100))).toBeNull();
  });

  it('returns zero MACD line when all prices are identical', () => {
    // If all prices are the same, EMA(12) = EMA(26) = price, MACD = 0
    const closes = Array(50).fill(100);
    const result = computeMACD(closes);
    expect(result).not.toBeNull();
    expect(result.macd).toBeCloseTo(0, 5);
    expect(result.signal).toBeCloseTo(0, 5);
    expect(result.histogram).toBeCloseTo(0, 5);
  });

  it('returns positive MACD when price is trending up', () => {
    // Linearly increasing prices: EMA(12) > EMA(26) → positive MACD
    const closes = [];
    for (let i = 0; i < 50; i++) {
      closes.push(100 + i);
    }
    const result = computeMACD(closes);
    expect(result).not.toBeNull();
    expect(result.macd).toBeGreaterThan(0);
  });

  it('returns negative MACD when price is trending down', () => {
    // Linearly decreasing prices: EMA(12) < EMA(26) → negative MACD
    const closes = [];
    for (let i = 0; i < 50; i++) {
      closes.push(200 - i);
    }
    const result = computeMACD(closes);
    expect(result).not.toBeNull();
    expect(result.macd).toBeLessThan(0);
  });

  it('histogram equals macd minus signal', () => {
    const closes = [];
    for (let i = 0; i < 50; i++) {
      closes.push(100 + Math.sin(i / 5) * 10);
    }
    const result = computeMACD(closes);
    expect(result).not.toBeNull();
    expect(result.histogram).toBeCloseTo(result.macd - result.signal, 10);
  });

  it('returns valid result with exactly 34 data points', () => {
    const closes = [];
    for (let i = 0; i < 34; i++) {
      closes.push(100 + i * 0.5);
    }
    const result = computeMACD(closes);
    expect(result).not.toBeNull();
    expect(typeof result.macd).toBe('number');
    expect(typeof result.signal).toBe('number');
    expect(typeof result.histogram).toBe('number');
  });
});

// ─── computeBollingerBands ──────────────────────────────────

describe('computeBollingerBands', () => {
  it('returns null when closes is null or undefined', () => {
    expect(computeBollingerBands(null)).toBeNull();
    expect(computeBollingerBands(undefined)).toBeNull();
  });

  it('returns null when insufficient data (need at least 20 values)', () => {
    expect(computeBollingerBands(Array(19).fill(100))).toBeNull();
    expect(computeBollingerBands([])).toBeNull();
  });

  it('bands collapse to middle when all prices are identical', () => {
    const closes = Array(20).fill(50);
    const result = computeBollingerBands(closes);
    expect(result).not.toBeNull();
    expect(result.middle).toBeCloseTo(50, 10);
    expect(result.upper).toBeCloseTo(50, 10);
    expect(result.lower).toBeCloseTo(50, 10);
  });

  it('computes correct values with known data', () => {
    // 20 values: 1, 2, 3, ..., 20
    // SMA(20) = (1+2+...+20)/20 = 210/20 = 10.5
    // Variance = sum((x - 10.5)^2) / 20
    // = ((-9.5)^2 + (-8.5)^2 + ... + (9.5)^2) / 20
    // = 2*(0.5^2 + 1.5^2 + 2.5^2 + ... + 9.5^2) / 20
    // = 2*(0.25 + 2.25 + 6.25 + 12.25 + 20.25 + 30.25 + 42.25 + 56.25 + 72.25 + 90.25) / 20
    // = 2*332.5 / 20 = 665/20 = 33.25
    // stddev = sqrt(33.25) ≈ 5.7663
    const closes = [];
    for (let i = 1; i <= 20; i++) {
      closes.push(i);
    }
    const result = computeBollingerBands(closes);
    expect(result.middle).toBeCloseTo(10.5, 5);
    expect(result.upper).toBeCloseTo(10.5 + 2 * Math.sqrt(33.25), 3);
    expect(result.lower).toBeCloseTo(10.5 - 2 * Math.sqrt(33.25), 3);
  });

  it('upper > middle > lower always', () => {
    const closes = [10, 12, 11, 13, 14, 12, 15, 16, 11, 13,
      14, 15, 12, 11, 16, 17, 13, 14, 15, 16];
    const result = computeBollingerBands(closes);
    expect(result.upper).toBeGreaterThan(result.middle);
    expect(result.middle).toBeGreaterThan(result.lower);
  });

  it('uses last 20 values when more data is provided', () => {
    // First 10 values are noise, last 20 are all 100
    const closes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, ...Array(20).fill(100)];
    const result = computeBollingerBands(closes);
    // Should use last 20 (all 100), so bands collapse
    expect(result.middle).toBeCloseTo(100, 10);
    expect(result.upper).toBeCloseTo(100, 10);
    expect(result.lower).toBeCloseTo(100, 10);
  });

  it('bands widen with higher volatility', () => {
    // Low volatility: all values near 100
    const lowVol = Array(20).fill(100).map((v, i) => v + (i % 2 === 0 ? 0.1 : -0.1));
    // High volatility: values swing widely
    const highVol = Array(20).fill(100).map((v, i) => v + (i % 2 === 0 ? 10 : -10));

    const lowResult = computeBollingerBands(lowVol);
    const highResult = computeBollingerBands(highVol);

    const lowWidth = lowResult.upper - lowResult.lower;
    const highWidth = highResult.upper - highResult.lower;
    expect(highWidth).toBeGreaterThan(lowWidth);
  });
});

// ─── computeAllIndicators ───────────────────────────────────

describe('computeAllIndicators', () => {
  it('returns all null values when data is insufficient', () => {
    const result = computeAllIndicators([1, 2, 3]);
    expect(result.ema9).toBeNull();
    expect(result.ema21).toBeNull();
    expect(result.ema50).toBeNull();
    expect(result.rsi14).toBeNull();
    expect(result.macd).toBeNull();
    expect(result.bollingerBands).toBeNull();
  });

  it('returns partial results when some indicators have enough data', () => {
    // 25 values: enough for EMA(9), EMA(21), RSI(14), Bollinger, but not EMA(50) or MACD
    const closes = [];
    for (let i = 0; i < 25; i++) {
      closes.push(100 + i);
    }
    const result = computeAllIndicators(closes);
    expect(result.ema9).not.toBeNull();
    expect(result.ema21).not.toBeNull();
    expect(result.ema50).toBeNull(); // need 50
    expect(result.rsi14).not.toBeNull();
    expect(result.macd).toBeNull(); // need 34
    expect(result.bollingerBands).not.toBeNull();
  });

  it('returns all values when sufficient data is provided', () => {
    // 60 values: enough for everything
    const closes = [];
    for (let i = 0; i < 60; i++) {
      closes.push(100 + Math.sin(i / 10) * 5);
    }
    const result = computeAllIndicators(closes);
    expect(result.ema9).not.toBeNull();
    expect(result.ema21).not.toBeNull();
    expect(result.ema50).not.toBeNull();
    expect(result.rsi14).not.toBeNull();
    expect(result.macd).not.toBeNull();
    expect(result.bollingerBands).not.toBeNull();
  });

  it('RSI is always between 0 and 100 when computed', () => {
    const closes = [];
    for (let i = 0; i < 60; i++) {
      closes.push(100 + Math.random() * 20 - 10);
    }
    const result = computeAllIndicators(closes);
    if (result.rsi14 !== null) {
      expect(result.rsi14).toBeGreaterThanOrEqual(0);
      expect(result.rsi14).toBeLessThanOrEqual(100);
    }
  });
});
