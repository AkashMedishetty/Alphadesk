// Production Risk Engine with circuit breaker and near-expiry blocking
// Validates: Requirements 5.1, 5.3, 5.5, 6.1, 6.2, 6.3, 6.4

import { isMarketHours } from '../utils/scheduler.js';

/**
 * Map of instrument prefixes to their weekly expiry day.
 * Day numbers follow JS Date convention: 0=Sunday, 1=Monday, ..., 6=Saturday.
 */
const EXPIRY_DAY_MAP = {
  NIFTY: 4,      // Thursday
  BANKNIFTY: 3,  // Wednesday
  SENSEX: 5,     // Friday
};

/**
 * Convert a Date to IST components.
 * @param {Date} date
 * @returns {{ day: number, hours: number, minutes: number, totalMinutes: number, istDate: Date }}
 */
function toIST(date) {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60_000;
  const istMs = utcMs + 5.5 * 60 * 60_000;
  const ist = new Date(istMs);
  const hours = ist.getHours();
  const minutes = ist.getMinutes();
  return {
    day: ist.getDay(),
    hours,
    minutes,
    totalMinutes: hours * 60 + minutes,
    istDate: ist,
  };
}

/**
 * Determine the expiry day for a given instrument string.
 * Checks for BANKNIFTY before NIFTY since "BANKNIFTY" contains "NIFTY".
 * @param {string} instrument
 * @returns {number|null} Day of week (0-6) or null if not recognized
 */
function getExpiryDay(instrument) {
  if (!instrument) return null;
  const upper = instrument.toUpperCase();
  // Check BANKNIFTY before NIFTY since BANKNIFTY contains NIFTY
  if (upper.includes('BANKNIFTY')) return EXPIRY_DAY_MAP.BANKNIFTY;
  if (upper.includes('SENSEX')) return EXPIRY_DAY_MAP.SENSEX;
  if (upper.includes('NIFTY')) return EXPIRY_DAY_MAP.NIFTY;
  return null;
}

class RiskEngine {
  /**
   * Evaluate a trading signal against risk parameters and context.
   *
   * @param {Object} signal - The proposed trading signal
   * @param {number} signal.entry - Entry price
   * @param {number} signal.target - Target price
   * @param {number} signal.stopLoss - Stop-loss price
   * @param {number} [signal.confidence] - Confidence percentage (0-100)
   * @param {number} [signal.consensus] - Number of agents agreeing
   * @param {string} [signal.instrument] - Instrument name (e.g. "NIFTY 23100 CE")
   *
   * @param {Object} riskParams - User's risk configuration
   * @param {number} [riskParams.paperCapital=100000] - Total paper capital
   * @param {number} [riskParams.maxRiskPct=2] - Max risk per trade as % of capital
   * @param {number} [riskParams.minRRRatio=1.5] - Minimum risk-reward ratio
   * @param {number} [riskParams.dailyLossLimit=5000] - Daily loss limit in currency
   * @param {number} [riskParams.weeklyLossLimit=15000] - Weekly loss limit in currency
   * @param {number} [riskParams.maxOpenTrades=3] - Maximum concurrent open trades
   *
   * @param {Object} context - Current trading context
   * @param {number} [context.openTrades=0] - Number of currently open trades
   * @param {number} [context.todayLoss=0] - Cumulative realized losses today
   * @param {number} [context.weekLoss=0] - Cumulative realized losses this week
   * @param {boolean} [context.circuitBreakerEnabled=false] - Whether circuit breaker is active
   * @param {number} [context.blockNearExpiryMinutes=0] - Minutes before expiry to block trades
   * @param {Date} [context.now] - Current time (for testability)
   *
   * @returns {{ verdict: 'APPROVED'|'VETOED', reason: string, checks: Object }}
   */
  evaluate(signal, riskParams = {}, context = {}) {
    const {
      paperCapital = 100000,
      maxRiskPct = 2,
      minRRRatio = 1.5,
      dailyLossLimit = 5000,
      weeklyLossLimit = 15000,
      maxOpenTrades = 3,
    } = riskParams;

    const {
      openTrades = 0,
      todayLoss = 0,
      weekLoss = 0,
      circuitBreakerEnabled = false,
      blockNearExpiryMinutes = 0,
      now = new Date(),
    } = context;

    // ── Circuit breaker check ──
    const circuitBreakerCheck = this._checkCircuitBreaker(
      circuitBreakerEnabled, todayLoss, dailyLossLimit
    );

    // ── Near-expiry check ──
    const nearExpiryCheck = this._checkNearExpiry(
      signal.instrument, blockNearExpiryMinutes, now
    );

    // If circuit breaker is tripped, veto immediately
    if (!circuitBreakerCheck.passed) {
      const checks = this._buildChecks(signal, riskParams, openTrades, todayLoss, weekLoss, circuitBreakerCheck, nearExpiryCheck);
      return {
        verdict: 'VETOED',
        reason: 'Circuit breaker activated',
        checks,
      };
    }

    // If near-expiry is tripped, veto immediately
    if (!nearExpiryCheck.passed) {
      const checks = this._buildChecks(signal, riskParams, openTrades, todayLoss, weekLoss, circuitBreakerCheck, nearExpiryCheck);
      return {
        verdict: 'VETOED',
        reason: 'Too close to expiry',
        checks,
      };
    }

    // ── Standard risk checks (preserved from existing evaluateRisk) ──
    const lotSize = signal.instrument?.toUpperCase().includes('BANKNIFTY') ? 15 : 25;
    const riskPerLot = Math.abs(signal.entry - signal.stopLoss) * lotSize;
    const riskPct = (riskPerLot / paperCapital) * 100;
    const reward = Math.abs(signal.target - signal.entry);
    const risk = Math.abs(signal.entry - signal.stopLoss);
    const rrRatio = risk > 0 ? (reward / risk) : 0;

    const riskPerTradeCheck = { passed: riskPct <= maxRiskPct, value: `${riskPct.toFixed(1)}% (limit: ${maxRiskPct}%)` };
    const riskRewardCheck = { passed: rrRatio >= minRRRatio, value: `1:${rrRatio.toFixed(2)} (min: 1:${minRRRatio})` };
    const dailyLossCheck = { passed: todayLoss < dailyLossLimit, remaining: `₹${(dailyLossLimit - todayLoss).toLocaleString('en-IN')}` };
    const weeklyLossCheck = { passed: weekLoss < weeklyLossLimit, remaining: `₹${(weeklyLossLimit - weekLoss).toLocaleString('en-IN')}` };
    const openTradesCheck = { passed: openTrades < maxOpenTrades, current: `${openTrades}/${maxOpenTrades}` };
    const confidenceCheck = { passed: (signal.confidence || 0) >= 55, value: `${signal.confidence || 0}%` };
    const consensusCheck = { passed: (signal.consensus || 0) >= 6, value: `${signal.consensus || 0}/11` };

    const checks = {
      riskPerTrade: riskPerTradeCheck,
      riskReward: riskRewardCheck,
      dailyLoss: dailyLossCheck,
      weeklyLoss: weeklyLossCheck,
      openTrades: openTradesCheck,
      confidence: confidenceCheck,
      consensus: consensusCheck,
      circuitBreaker: circuitBreakerCheck,
      nearExpiry: nearExpiryCheck,
    };

    const allPassed = Object.values(checks).every(c => c.passed);
    const failedChecks = Object.entries(checks).filter(([, c]) => !c.passed).map(([k]) => k);

    return {
      verdict: allPassed ? 'APPROVED' : 'VETOED',
      reason: allPassed
        ? `All risk checks passed. Risk: ${riskPct.toFixed(1)}% of capital. RR: 1:${rrRatio.toFixed(2)}. ${openTrades}/${maxOpenTrades} open trades. Daily loss remaining: ₹${(dailyLossLimit - todayLoss).toLocaleString('en-IN')}.`
        : `VETOED — Failed checks: ${failedChecks.join(', ')}. ${failedChecks.includes('riskPerTrade') ? `Risk ${riskPct.toFixed(1)}% exceeds ${maxRiskPct}% limit.` : ''} ${failedChecks.includes('riskReward') ? `RR 1:${rrRatio.toFixed(2)} below 1:${minRRRatio} minimum.` : ''}`.trim(),
      checks,
    };
  }

  /**
   * Check circuit breaker condition.
   * @param {boolean} enabled
   * @param {number} todayLoss
   * @param {number} dailyLossLimit
   * @returns {{ passed: boolean, value: string }}
   */
  _checkCircuitBreaker(enabled, todayLoss, dailyLossLimit) {
    if (!enabled) {
      return { passed: true, value: 'disabled' };
    }
    const tripped = todayLoss >= dailyLossLimit;
    return {
      passed: !tripped,
      value: tripped
        ? `Tripped: loss ₹${todayLoss.toLocaleString('en-IN')} >= limit ₹${dailyLossLimit.toLocaleString('en-IN')}`
        : `OK: loss ₹${todayLoss.toLocaleString('en-IN')} < limit ₹${dailyLossLimit.toLocaleString('en-IN')}`,
    };
  }

  /**
   * Check near-expiry blocking condition.
   * @param {string} instrument
   * @param {number} blockMinutes - Minutes before 3:30 PM IST to block
   * @param {Date} now
   * @returns {{ passed: boolean, value: string }}
   */
  _checkNearExpiry(instrument, blockMinutes, now) {
    if (!blockMinutes || blockMinutes <= 0) {
      return { passed: true, value: 'disabled' };
    }

    const expiryDay = getExpiryDay(instrument);
    if (expiryDay === null) {
      return { passed: true, value: 'unknown instrument, skipped' };
    }

    const ist = toIST(now);

    // Only block on the expiry day itself
    if (ist.day !== expiryDay) {
      return { passed: true, value: 'not expiry day' };
    }

    // Market close is 3:30 PM IST = 930 minutes from midnight
    const marketCloseMinutes = 15 * 60 + 30; // 930
    const blockStartMinutes = marketCloseMinutes - blockMinutes;
    const currentMinutes = ist.totalMinutes;

    if (currentMinutes >= blockStartMinutes && currentMinutes <= marketCloseMinutes) {
      const minutesLeft = marketCloseMinutes - currentMinutes;
      return {
        passed: false,
        value: `${minutesLeft} min to expiry close, within ${blockMinutes} min block window`,
      };
    }

    return { passed: true, value: 'outside block window' };
  }

  /**
   * Build the full checks object (used when circuit breaker or near-expiry vetoes early).
   * @private
   */
  _buildChecks(signal, riskParams, openTrades, todayLoss, weekLoss, circuitBreakerCheck, nearExpiryCheck) {
    const {
      paperCapital = 100000,
      maxRiskPct = 2,
      minRRRatio = 1.5,
      dailyLossLimit = 5000,
      weeklyLossLimit = 15000,
      maxOpenTrades = 3,
    } = riskParams;

    const lotSize = signal.instrument?.toUpperCase().includes('BANKNIFTY') ? 15 : 25;
    const riskPerLot = Math.abs(signal.entry - signal.stopLoss) * lotSize;
    const riskPct = (riskPerLot / paperCapital) * 100;
    const reward = Math.abs(signal.target - signal.entry);
    const risk = Math.abs(signal.entry - signal.stopLoss);
    const rrRatio = risk > 0 ? (reward / risk) : 0;

    return {
      riskPerTrade: { passed: riskPct <= maxRiskPct, value: `${riskPct.toFixed(1)}% (limit: ${maxRiskPct}%)` },
      riskReward: { passed: rrRatio >= minRRRatio, value: `1:${rrRatio.toFixed(2)} (min: 1:${minRRRatio})` },
      dailyLoss: { passed: todayLoss < dailyLossLimit, remaining: `₹${(dailyLossLimit - todayLoss).toLocaleString('en-IN')}` },
      weeklyLoss: { passed: weekLoss < weeklyLossLimit, remaining: `₹${(weeklyLossLimit - weekLoss).toLocaleString('en-IN')}` },
      openTrades: { passed: openTrades < maxOpenTrades, current: `${openTrades}/${maxOpenTrades}` },
      confidence: { passed: (signal.confidence || 0) >= 55, value: `${signal.confidence || 0}%` },
      consensus: { passed: (signal.consensus || 0) >= 6, value: `${signal.consensus || 0}/11` },
      circuitBreaker: circuitBreakerCheck,
      nearExpiry: nearExpiryCheck,
    };
  }
}

export { RiskEngine, getExpiryDay, toIST, EXPIRY_DAY_MAP };
export default RiskEngine;
