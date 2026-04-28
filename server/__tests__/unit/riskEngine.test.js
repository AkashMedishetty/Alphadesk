// Unit tests for RiskEngine
// Validates: Requirements 5.1, 5.3, 5.5, 6.1, 6.2, 6.3, 6.4

import { describe, it, expect } from 'vitest';
import { RiskEngine, getExpiryDay, toIST } from '../../services/riskEngine.js';

// ── Helpers ──

/** Create a valid signal that passes all standard checks by default. */
function makeSignal(overrides = {}) {
  return {
    entry: 100,
    target: 160,
    stopLoss: 80,
    confidence: 70,
    consensus: 8,
    instrument: 'NIFTY 23100 CE',
    ...overrides,
  };
}

/** Default risk params that allow the default signal to pass. */
function makeRiskParams(overrides = {}) {
  return {
    paperCapital: 100000,
    maxRiskPct: 2,
    minRRRatio: 1.5,
    dailyLossLimit: 5000,
    weeklyLossLimit: 15000,
    maxOpenTrades: 3,
    ...overrides,
  };
}

/** Default context with no losses and no special features. */
function makeContext(overrides = {}) {
  return {
    openTrades: 0,
    todayLoss: 0,
    weekLoss: 0,
    circuitBreakerEnabled: false,
    blockNearExpiryMinutes: 0,
    ...overrides,
  };
}

/**
 * Create a Date in UTC that corresponds to a specific IST time.
 * IST = UTC + 5:30, so UTC = IST - 5:30.
 * @param {number} year
 * @param {number} month - 0-indexed
 * @param {number} day
 * @param {number} hours - IST hours
 * @param {number} minutes - IST minutes
 * @returns {Date}
 */
function istDate(year, month, day, hours, minutes) {
  // Create the date as if it were IST, then subtract 5:30 to get UTC
  const utcHours = hours - 5;
  const utcMinutes = minutes - 30;
  return new Date(Date.UTC(year, month, day, utcHours, utcMinutes, 0));
}

describe('RiskEngine', () => {
  const engine = new RiskEngine();

  // ═══════════════════════════════════════════════════════════
  // Standard risk checks (preserved from existing evaluateRisk)
  // ═══════════════════════════════════════════════════════════

  describe('standard risk checks', () => {
    it('approves a signal that passes all checks', () => {
      const result = engine.evaluate(makeSignal(), makeRiskParams(), makeContext());
      expect(result.verdict).toBe('APPROVED');
      expect(result.checks.riskPerTrade.passed).toBe(true);
      expect(result.checks.riskReward.passed).toBe(true);
      expect(result.checks.dailyLoss.passed).toBe(true);
      expect(result.checks.weeklyLoss.passed).toBe(true);
      expect(result.checks.openTrades.passed).toBe(true);
      expect(result.checks.confidence.passed).toBe(true);
      expect(result.checks.consensus.passed).toBe(true);
      expect(result.checks.circuitBreaker.passed).toBe(true);
      expect(result.checks.nearExpiry.passed).toBe(true);
    });

    it('vetoes when risk per trade exceeds maxRiskPct', () => {
      // entry=100, SL=80 → risk=20 per unit, lot=25 → riskPerLot=500
      // 500/100000 * 100 = 0.5% — passes with maxRiskPct=2
      // With maxRiskPct=0.1 → should fail
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ maxRiskPct: 0.1 }),
        makeContext()
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.riskPerTrade.passed).toBe(false);
    });

    it('vetoes when risk-reward ratio is below minimum', () => {
      // entry=100, target=110, SL=80 → reward=10, risk=20 → RR=0.5
      const result = engine.evaluate(
        makeSignal({ target: 110 }),
        makeRiskParams({ minRRRatio: 1.5 }),
        makeContext()
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.riskReward.passed).toBe(false);
    });

    it('vetoes when daily loss exceeds limit', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ todayLoss: 5001 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.dailyLoss.passed).toBe(false);
    });

    it('vetoes when weekly loss exceeds limit', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ weeklyLossLimit: 15000 }),
        makeContext({ weekLoss: 15001 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.weeklyLoss.passed).toBe(false);
    });

    it('vetoes when open trades at max', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ maxOpenTrades: 3 }),
        makeContext({ openTrades: 3 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.openTrades.passed).toBe(false);
    });

    it('vetoes when confidence is below 55%', () => {
      const result = engine.evaluate(
        makeSignal({ confidence: 50 }),
        makeRiskParams(),
        makeContext()
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.confidence.passed).toBe(false);
    });

    it('vetoes when consensus is below 6', () => {
      const result = engine.evaluate(
        makeSignal({ consensus: 5 }),
        makeRiskParams(),
        makeContext()
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.checks.consensus.passed).toBe(false);
    });

    it('uses lot size 15 for BANKNIFTY instruments', () => {
      // entry=100, SL=80 → risk=20, lot=15 → riskPerLot=300
      // 300/100000 * 100 = 0.3%
      const result = engine.evaluate(
        makeSignal({ instrument: 'BANKNIFTY 48000 CE' }),
        makeRiskParams(),
        makeContext()
      );
      expect(result.verdict).toBe('APPROVED');
      expect(result.checks.riskPerTrade.value).toContain('0.3%');
    });

    it('uses lot size 25 for NIFTY instruments', () => {
      // entry=100, SL=80 → risk=20, lot=25 → riskPerLot=500
      // 500/100000 * 100 = 0.5%
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext()
      );
      expect(result.checks.riskPerTrade.value).toContain('0.5%');
    });

    it('returns all 9 check keys in the checks object', () => {
      const result = engine.evaluate(makeSignal(), makeRiskParams(), makeContext());
      const expectedKeys = [
        'riskPerTrade', 'riskReward', 'dailyLoss', 'weeklyLoss',
        'openTrades', 'confidence', 'consensus', 'circuitBreaker', 'nearExpiry',
      ];
      expect(Object.keys(result.checks)).toEqual(expectedKeys);
    });

    it('lists all failed checks in the reason when vetoed', () => {
      const result = engine.evaluate(
        makeSignal({ confidence: 40, consensus: 3 }),
        makeRiskParams(),
        makeContext()
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toContain('confidence');
      expect(result.reason).toContain('consensus');
    });
  });

  // ═══════════════════════════════════════════════════════════
  // Circuit breaker
  // ═══════════════════════════════════════════════════════════

  describe('circuit breaker', () => {
    it('vetoes when circuit breaker enabled and todayLoss >= dailyLossLimit', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ circuitBreakerEnabled: true, todayLoss: 5000 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Circuit breaker activated');
      expect(result.checks.circuitBreaker.passed).toBe(false);
    });

    it('vetoes when circuit breaker enabled and todayLoss > dailyLossLimit', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ circuitBreakerEnabled: true, todayLoss: 7000 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Circuit breaker activated');
    });

    it('passes when circuit breaker enabled but todayLoss < dailyLossLimit', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ circuitBreakerEnabled: true, todayLoss: 4999 })
      );
      expect(result.checks.circuitBreaker.passed).toBe(true);
    });

    it('skips circuit breaker check when disabled, even with high losses', () => {
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ circuitBreakerEnabled: false, todayLoss: 10000 })
      );
      expect(result.checks.circuitBreaker.passed).toBe(true);
      expect(result.checks.circuitBreaker.value).toBe('disabled');
      // Note: the standard dailyLoss check still applies
      expect(result.checks.dailyLoss.passed).toBe(false);
    });

    it('circuit breaker takes priority over other checks', () => {
      // Even if all other checks would pass, circuit breaker vetoes
      const result = engine.evaluate(
        makeSignal(),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({ circuitBreakerEnabled: true, todayLoss: 5000 })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Circuit breaker activated');
    });
  });

  // ═══════════════════════════════════════════════════════════
  // Near-expiry blocking
  // ═══════════════════════════════════════════════════════════

  describe('near-expiry blocking', () => {
    it('vetoes NIFTY on Thursday within block window', () => {
      // Thursday, 2025-01-09, 3:10 PM IST → 20 min before 3:30 PM
      const now = istDate(2025, 0, 9, 15, 10);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Too close to expiry');
      expect(result.checks.nearExpiry.passed).toBe(false);
    });

    it('vetoes BANKNIFTY on Wednesday within block window', () => {
      // Wednesday, 2025-01-08, 3:15 PM IST → 15 min before 3:30 PM
      const now = istDate(2025, 0, 8, 15, 15);
      const result = engine.evaluate(
        makeSignal({ instrument: 'BANKNIFTY 48000 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Too close to expiry');
    });

    it('vetoes SENSEX on Friday within block window', () => {
      // Friday, 2025-01-10, 3:05 PM IST → 25 min before 3:30 PM
      const now = istDate(2025, 0, 10, 15, 5);
      const result = engine.evaluate(
        makeSignal({ instrument: 'SENSEX 72000 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Too close to expiry');
    });

    it('passes NIFTY on Thursday outside block window', () => {
      // Thursday, 2025-01-09, 10:00 AM IST → well before block window
      const now = istDate(2025, 0, 9, 10, 0);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.checks.nearExpiry.passed).toBe(true);
    });

    it('passes NIFTY on non-expiry day (Monday)', () => {
      // Monday, 2025-01-06, 3:15 PM IST → not Thursday
      const now = istDate(2025, 0, 6, 15, 15);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.checks.nearExpiry.passed).toBe(true);
      expect(result.checks.nearExpiry.value).toBe('not expiry day');
    });

    it('skips near-expiry check when blockNearExpiryMinutes is 0', () => {
      // Thursday, 3:29 PM IST — would be blocked if enabled
      const now = istDate(2025, 0, 9, 15, 29);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 0, now })
      );
      expect(result.checks.nearExpiry.passed).toBe(true);
      expect(result.checks.nearExpiry.value).toBe('disabled');
    });

    it('passes for unknown instrument', () => {
      const now = istDate(2025, 0, 9, 15, 15);
      const result = engine.evaluate(
        makeSignal({ instrument: 'UNKNOWN 1000 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.checks.nearExpiry.passed).toBe(true);
      expect(result.checks.nearExpiry.value).toBe('unknown instrument, skipped');
    });

    it('vetoes at exactly the block boundary', () => {
      // Thursday, 3:00 PM IST with 30 min block → exactly at boundary
      const now = istDate(2025, 0, 9, 15, 0);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Too close to expiry');
    });

    it('passes just before the block boundary', () => {
      // Thursday, 2:59 PM IST with 30 min block → 1 min before boundary
      const now = istDate(2025, 0, 9, 14, 59);
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams(),
        makeContext({ blockNearExpiryMinutes: 30, now })
      );
      expect(result.checks.nearExpiry.passed).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════
  // getExpiryDay helper
  // ═══════════════════════════════════════════════════════════

  describe('getExpiryDay', () => {
    it('returns Thursday (4) for NIFTY', () => {
      expect(getExpiryDay('NIFTY 23100 CE')).toBe(4);
    });

    it('returns Wednesday (3) for BANKNIFTY', () => {
      expect(getExpiryDay('BANKNIFTY 48000 CE')).toBe(3);
    });

    it('returns Friday (5) for SENSEX', () => {
      expect(getExpiryDay('SENSEX 72000 CE')).toBe(5);
    });

    it('returns null for unknown instrument', () => {
      expect(getExpiryDay('UNKNOWN 1000 CE')).toBeNull();
    });

    it('returns null for null/undefined instrument', () => {
      expect(getExpiryDay(null)).toBeNull();
      expect(getExpiryDay(undefined)).toBeNull();
    });

    it('is case-insensitive', () => {
      expect(getExpiryDay('nifty 23100 ce')).toBe(4);
      expect(getExpiryDay('BankNifty 48000 PE')).toBe(3);
    });

    it('matches BANKNIFTY before NIFTY', () => {
      // "BANKNIFTY" contains "NIFTY", so BANKNIFTY should match first
      expect(getExpiryDay('BANKNIFTY 48000 CE')).toBe(3);
    });
  });

  // ═══════════════════════════════════════════════════════════
  // toIST helper
  // ═══════════════════════════════════════════════════════════

  describe('toIST', () => {
    it('converts UTC midnight to 5:30 AM IST', () => {
      const utcMidnight = new Date(Date.UTC(2025, 0, 1, 0, 0, 0));
      const ist = toIST(utcMidnight);
      expect(ist.hours).toBe(5);
      expect(ist.minutes).toBe(30);
    });

    it('returns correct day of week', () => {
      // 2025-01-09 is a Thursday
      const date = istDate(2025, 0, 9, 12, 0);
      const ist = toIST(date);
      expect(ist.day).toBe(4); // Thursday
    });
  });

  // ═══════════════════════════════════════════════════════════
  // Edge cases and combined scenarios
  // ═══════════════════════════════════════════════════════════

  describe('combined scenarios', () => {
    it('circuit breaker takes priority over near-expiry', () => {
      // Both circuit breaker and near-expiry would trigger
      const now = istDate(2025, 0, 9, 15, 15); // Thursday 3:15 PM IST
      const result = engine.evaluate(
        makeSignal({ instrument: 'NIFTY 23100 CE' }),
        makeRiskParams({ dailyLossLimit: 5000 }),
        makeContext({
          circuitBreakerEnabled: true,
          todayLoss: 5000,
          blockNearExpiryMinutes: 30,
          now,
        })
      );
      expect(result.verdict).toBe('VETOED');
      expect(result.reason).toBe('Circuit breaker activated');
    });

    it('handles zero stop-loss risk gracefully', () => {
      const result = engine.evaluate(
        makeSignal({ entry: 100, stopLoss: 100 }),
        makeRiskParams(),
        makeContext()
      );
      // risk=0, riskPct=0 → passes riskPerTrade
      // reward/risk = 60/0 = 0 → fails riskReward
      expect(result.checks.riskPerTrade.passed).toBe(true);
      expect(result.checks.riskReward.passed).toBe(false);
    });

    it('uses default values when params are empty', () => {
      const result = engine.evaluate(makeSignal(), {}, {});
      expect(result.verdict).toBe('APPROVED');
    });
  });
});
