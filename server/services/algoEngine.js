// Algo Engine — production algo agents using real market data and sensitivity controls
// Validates: Requirements 3.7, 3.8, 3.9, 4.1, 4.2, 4.3, 4.4, 4.5

import logger from '../utils/logger.js';
import { computeAllIndicators } from './technicalIndicators.js';

/**
 * Compute the threshold for a given sensitivity value.
 * Scales linearly from 10% deviation at sensitivity=1 to 80% at sensitivity=10.
 *
 * @param {number} sensitivity - Integer 1–10
 * @returns {number} threshold (0.10 to 0.80)
 */
function computeThreshold(sensitivity) {
  const clamped = Math.max(1, Math.min(10, sensitivity));
  return 0.10 + (clamped - 1) * (0.80 - 0.10) / 9;
}

/**
 * Compute confidence based on how far the deviation exceeds the threshold.
 * Returns a value between 30 and 95.
 *
 * @param {number} deviation - The absolute deviation value (0–1 range typically)
 * @param {number} threshold - The threshold that was exceeded
 * @returns {number} confidence 30–95
 */
function computeConfidence(deviation, threshold) {
  if (threshold <= 0) return 50;
  const excess = (deviation - threshold) / threshold;
  return Math.round(Math.min(95, Math.max(30, 30 + excess * 65)));
}

/**
 * Determine strength label from confidence.
 * @param {number} confidence
 * @returns {'strong'|'moderate'|'weak'}
 */
function strengthFromConfidence(confidence) {
  if (confidence >= 70) return 'strong';
  if (confidence >= 50) return 'moderate';
  return 'weak';
}

/**
 * Build a NEUTRAL result for when data is unavailable.
 * @param {string} agentName
 * @param {number} sensitivity
 * @param {string} [note]
 * @param {string} [dataSource]
 * @returns {import('./algoEngine.js').AlgoSignal}
 */
function neutralResult(agentName, sensitivity, note, dataSource = 'synthetic') {
  return {
    bias: 'NEUTRAL',
    strength: 'weak',
    confidence: 0,
    reason: note || `${agentName}: Insufficient data to compute signal.`,
    metrics: {},
    sensitivityApplied: sensitivity,
    dataSource,
  };
}

// ─── Individual Algo Agents ──────────────────────────────────

/**
 * MomentumBot — Uses EMA alignment (9/21/50) + MACD histogram for trend confirmation.
 *
 * With real indicators: uses actual EMA(9), EMA(21), EMA(50) values and MACD histogram.
 * Synthetic fallback: derives EMAs from price/prevClose (legacy behavior).
 *
 * @param {Object} marketData - Market data from MarketDataService
 * @param {number} sensitivity - Sensitivity 1-10
 * @param {Object|null} [indicators] - Real indicators from technicalIndicators.computeAllIndicators()
 * @returns {AlgoSignal}
 */
function computeMomentum(marketData, sensitivity, indicators) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  // If real indicators are available, use them
  if (indicators && indicators.ema9 != null && indicators.ema21 != null && indicators.ema50 != null) {
    return _computeMomentumReal(indicators, sens, threshold);
  }

  // Synthetic fallback (legacy behavior)
  return _computeMomentumSynthetic(marketData, sens, threshold);
}

/**
 * MomentumBot with real EMA + MACD indicators.
 */
function _computeMomentumReal(indicators, sens, threshold) {
  const { ema9, ema21, ema50, macd } = indicators;

  // Compute alignment score from real EMAs
  const spread = Math.abs(ema50 - ema9) || 1;
  let alignmentScore = 0;

  if (ema9 > ema21 && ema21 > ema50) {
    // Perfect bullish alignment
    alignmentScore = Math.min(1, (ema9 - ema50) / (ema50 * 0.02 || 1));
  } else if (ema9 < ema21 && ema21 < ema50) {
    // Perfect bearish alignment
    alignmentScore = -Math.min(1, (ema50 - ema9) / (ema50 * 0.02 || 1));
  } else {
    // Mixed — partial alignment
    const bullishPart = Math.max(0, ema9 - ema21) + Math.max(0, ema21 - ema50);
    const bearishPart = Math.max(0, ema21 - ema9) + Math.max(0, ema50 - ema21);
    alignmentScore = (bullishPart - bearishPart) / (spread || 1) * 0.5;
  }

  // MACD histogram for trend confirmation (boost alignment if MACD agrees)
  let macdConfirmation = 0;
  if (macd && macd.histogram != null) {
    // Normalize histogram relative to a typical range
    macdConfirmation = Math.max(-0.2, Math.min(0.2, macd.histogram / (ema50 * 0.001 || 1) * 0.1));
    // Add MACD confirmation to alignment score (capped contribution)
    if ((alignmentScore > 0 && macd.histogram > 0) || (alignmentScore < 0 && macd.histogram < 0)) {
      alignmentScore += macdConfirmation;
    }
  }

  // Clamp alignment score to [-1, 1]
  alignmentScore = Math.max(-1, Math.min(1, alignmentScore));
  const deviation = Math.abs(alignmentScore);

  const metrics = {
    ema9: +ema9.toFixed(1),
    ema21: +ema21.toFixed(1),
    ema50: +ema50.toFixed(1),
    alignmentScore: +alignmentScore.toFixed(3),
  };
  if (macd) {
    metrics.macdHistogram = +macd.histogram.toFixed(3);
  }

  if (deviation < threshold) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviation / threshold) * 30)),
      reason: `EMA 9: ${ema9.toFixed(1)}, EMA 21: ${ema21.toFixed(1)}, EMA 50: ${ema50.toFixed(1)}. Alignment score ${alignmentScore.toFixed(3)} below threshold ${threshold.toFixed(2)}. No clear trend.`,
      metrics,
      sensitivityApplied: sens,
      dataSource: 'real',
    };
  }

  const bias = alignmentScore > 0 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviation, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `EMA 9: ${ema9.toFixed(1)}, EMA 21: ${ema21.toFixed(1)}, EMA 50: ${ema50.toFixed(1)}. ${bias === 'BULL' ? 'Bullish alignment — 9 > 21 > 50.' : 'Bearish alignment — 9 < 21 < 50.'}${macd ? ` MACD histogram: ${macd.histogram.toFixed(3)} confirms trend.` : ''} Alignment score ${alignmentScore.toFixed(3)} exceeds threshold ${threshold.toFixed(2)}.`,
    metrics,
    sensitivityApplied: sens,
    dataSource: 'real',
  };
}

/**
 * MomentumBot synthetic fallback (legacy behavior with [SYNTHETIC] flag).
 */
function _computeMomentumSynthetic(marketData, sens, threshold) {
  const nifty = marketData?.['NIFTY 50'] ?? marketData?.NIFTY;
  if (!nifty || nifty.price == null || nifty.price === 0) {
    return neutralResult('MomentumBot', sens, 'MomentumBot: No NIFTY price data available.', 'synthetic');
  }

  const price = nifty.price;
  const prevClose = nifty.prevClose || price;

  // Derive synthetic EMA values from price and change
  const ema9 = price;
  const ema21 = price - (price - prevClose) * 0.3;
  const ema50 = price - (price - prevClose) * 0.6;

  // Compute alignment score
  const spread = Math.abs(ema50 - ema9) || 1;
  let alignmentScore = 0;

  if (ema9 > ema21 && ema21 > ema50) {
    alignmentScore = Math.min(1, (ema9 - ema50) / (prevClose * 0.02 || 1));
  } else if (ema9 < ema21 && ema21 < ema50) {
    alignmentScore = -Math.min(1, (ema50 - ema9) / (prevClose * 0.02 || 1));
  } else {
    const bullishPart = Math.max(0, ema9 - ema21) + Math.max(0, ema21 - ema50);
    const bearishPart = Math.max(0, ema21 - ema9) + Math.max(0, ema50 - ema21);
    alignmentScore = (bullishPart - bearishPart) / (spread || 1) * 0.5;
  }

  const deviation = Math.abs(alignmentScore);

  if (deviation < threshold) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviation / threshold) * 30)),
      reason: `[SYNTHETIC] EMA 9: ${ema9.toFixed(1)}, EMA 21: ${ema21.toFixed(1)}, EMA 50: ${ema50.toFixed(1)}. Alignment score ${alignmentScore.toFixed(3)} below threshold ${threshold.toFixed(2)}. No clear trend.`,
      metrics: { ema9: +ema9.toFixed(1), ema21: +ema21.toFixed(1), ema50: +ema50.toFixed(1), alignmentScore: +alignmentScore.toFixed(3) },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = alignmentScore > 0 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviation, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `[SYNTHETIC] EMA 9: ${ema9.toFixed(1)}, EMA 21: ${ema21.toFixed(1)}, EMA 50: ${ema50.toFixed(1)}. ${bias === 'BULL' ? 'Bullish alignment — 9 > 21 > 50.' : 'Bearish alignment — 9 < 21 < 50.'} Alignment score ${alignmentScore.toFixed(3)} exceeds threshold ${threshold.toFixed(2)}.`,
    metrics: { ema9: +ema9.toFixed(1), ema21: +ema21.toFixed(1), ema50: +ema50.toFixed(1), alignmentScore: +alignmentScore.toFixed(3) },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

/**
 * MeanRevBot — Uses RSI(14) + Bollinger Band position for mean reversion confirmation.
 *
 * With real indicators: uses actual RSI(14) and Bollinger Band position.
 * Synthetic fallback: maps change% to fake RSI (legacy behavior).
 *
 * @param {Object} marketData - Market data from MarketDataService
 * @param {number} sensitivity - Sensitivity 1-10
 * @param {Object|null} [indicators] - Real indicators from technicalIndicators.computeAllIndicators()
 * @returns {AlgoSignal}
 */
function computeMeanReversion(marketData, sensitivity, indicators) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  // If real indicators are available, use them
  if (indicators && indicators.rsi14 != null) {
    return _computeMeanReversionReal(indicators, marketData, sens, threshold);
  }

  // Synthetic fallback (legacy behavior)
  return _computeMeanReversionSynthetic(marketData, sens, threshold);
}

/**
 * MeanRevBot with real RSI + Bollinger Bands.
 */
function _computeMeanReversionReal(indicators, marketData, sens, threshold) {
  const { rsi14, bollingerBands } = indicators;

  const deviationFromNeutral = Math.abs(rsi14 - 50);
  const requiredDeviation = threshold * 50;

  // Bollinger Band position for confirmation
  let bbPosition = null;
  let bbConfirmation = '';
  if (bollingerBands && marketData) {
    const nifty = marketData?.['NIFTY 50'] ?? marketData?.NIFTY;
    const price = nifty?.price;
    if (price != null && bollingerBands.upper !== bollingerBands.lower) {
      // Position: 0 = at lower band, 1 = at upper band
      bbPosition = (price - bollingerBands.lower) / (bollingerBands.upper - bollingerBands.lower);
      if (bbPosition < 0.2) {
        bbConfirmation = ' Price near lower Bollinger Band — supports oversold thesis.';
      } else if (bbPosition > 0.8) {
        bbConfirmation = ' Price near upper Bollinger Band — supports overbought thesis.';
      }
    }
  }

  const metrics = {
    rsi: +rsi14.toFixed(1),
    deviationFromNeutral: +deviationFromNeutral.toFixed(1),
  };
  if (bbPosition != null) {
    metrics.bollingerPosition = +bbPosition.toFixed(3);
  }
  if (bollingerBands) {
    metrics.bollingerUpper = +bollingerBands.upper.toFixed(1);
    metrics.bollingerMiddle = +bollingerBands.middle.toFixed(1);
    metrics.bollingerLower = +bollingerBands.lower.toFixed(1);
  }

  if (deviationFromNeutral < requiredDeviation) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviationFromNeutral / requiredDeviation) * 30)),
      reason: `RSI(14) at ${rsi14.toFixed(1)} — neutral zone. Deviation ${deviationFromNeutral.toFixed(1)} from 50 below required ${requiredDeviation.toFixed(1)} (threshold ${threshold.toFixed(2)}).`,
      metrics,
      sensitivityApplied: sens,
      dataSource: 'real',
    };
  }

  // Oversold → BULL (expect reversion up), Overbought → BEAR (expect reversion down)
  const bias = rsi14 < 50 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviationFromNeutral / 50, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `RSI(14) at ${rsi14.toFixed(1)} — ${bias === 'BULL' ? 'oversold, reversal likely' : 'overbought, pullback likely'}. Deviation ${deviationFromNeutral.toFixed(1)} from 50 exceeds required ${requiredDeviation.toFixed(1)}.${bbConfirmation}`,
    metrics,
    sensitivityApplied: sens,
    dataSource: 'real',
  };
}

/**
 * MeanRevBot synthetic fallback (legacy behavior with [SYNTHETIC] flag).
 */
function _computeMeanReversionSynthetic(marketData, sens, threshold) {
  const nifty = marketData?.['NIFTY 50'] ?? marketData?.NIFTY;
  if (!nifty || nifty.price == null || nifty.price === 0) {
    return neutralResult('MeanRevBot', sens, 'MeanRevBot: No NIFTY price data available.', 'synthetic');
  }

  const price = nifty.price;
  const prevClose = nifty.prevClose || price;
  const changePct = prevClose !== 0 ? ((price - prevClose) / prevClose) * 100 : 0;

  // Map change% to RSI-like value
  const rsi = Math.max(0, Math.min(100, 50 + changePct * 12.5));

  const deviationFromNeutral = Math.abs(rsi - 50);
  const requiredDeviation = threshold * 50;

  if (deviationFromNeutral < requiredDeviation) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviationFromNeutral / requiredDeviation) * 30)),
      reason: `[SYNTHETIC] RSI(14) at ${rsi.toFixed(1)} — neutral zone. Deviation ${deviationFromNeutral.toFixed(1)} from 50 below required ${requiredDeviation.toFixed(1)} (threshold ${threshold.toFixed(2)}).`,
      metrics: { rsi: +rsi.toFixed(1), deviationFromNeutral: +deviationFromNeutral.toFixed(1) },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = rsi < 50 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviationFromNeutral / 50, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `[SYNTHETIC] RSI(14) at ${rsi.toFixed(1)} — ${bias === 'BULL' ? 'oversold, reversal likely' : 'overbought, pullback likely'}. Deviation ${deviationFromNeutral.toFixed(1)} from 50 exceeds required ${requiredDeviation.toFixed(1)}.`,
    metrics: { rsi: +rsi.toFixed(1), deviationFromNeutral: +deviationFromNeutral.toFixed(1) },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

/**
 * OIWatchBot — Uses options chain OI data.
 */
function computeOIWatch(optionsChain, sensitivity) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  if (!optionsChain?.strikes || optionsChain.strikes.length === 0) {
    return neutralResult('OIWatchBot', sens, 'OIWatchBot: No options chain data available.');
  }

  let totalPeOI = 0;
  let totalCeOI = 0;

  for (const strike of optionsChain.strikes) {
    totalPeOI += strike.peOI ?? 0;
    totalCeOI += strike.ceOI ?? 0;
  }

  if (totalCeOI === 0 && totalPeOI === 0) {
    return neutralResult('OIWatchBot', sens, 'OIWatchBot: No OI data in options chain.');
  }

  const ratio = totalCeOI > 0 ? totalPeOI / totalCeOI : (totalPeOI > 0 ? 2.0 : 1.0);
  const deviation = Math.abs(ratio - 1.0);

  if (deviation < threshold) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviation / threshold) * 30)),
      reason: `PE/CE OI ratio: ${ratio.toFixed(3)}. Deviation ${deviation.toFixed(3)} from 1.0 below threshold ${threshold.toFixed(2)}. Balanced OI.`,
      metrics: { totalPeOI, totalCeOI, peceRatio: +ratio.toFixed(3) },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = ratio > 1.0 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviation, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `PE/CE OI ratio: ${ratio.toFixed(3)}. ${bias === 'BULL' ? 'Heavy PE writing — support building.' : 'Heavy CE writing — resistance forming.'} Deviation ${deviation.toFixed(3)} exceeds threshold ${threshold.toFixed(2)}.`,
    metrics: { totalPeOI, totalCeOI, peceRatio: +ratio.toFixed(3) },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

/**
 * PCRBot — Uses Put-Call Ratio from options chain.
 */
function computePCR(optionsChain, sensitivity) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  if (!optionsChain?.strikes || optionsChain.strikes.length === 0) {
    return neutralResult('PCRBot', sens, 'PCRBot: No options chain data available.');
  }

  let totalPeOI = 0;
  let totalCeOI = 0;

  for (const strike of optionsChain.strikes) {
    totalPeOI += strike.peOI ?? 0;
    totalCeOI += strike.ceOI ?? 0;
  }

  if (totalCeOI === 0 && totalPeOI === 0) {
    return neutralResult('PCRBot', sens, 'PCRBot: No OI data for PCR calculation.');
  }

  const pcr = totalCeOI > 0 ? totalPeOI / totalCeOI : (totalPeOI > 0 ? 2.0 : 1.0);
  const deviation = Math.abs(pcr - 1.0);

  if (deviation < threshold) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviation / threshold) * 30)),
      reason: `PCR (OI) at ${pcr.toFixed(3)} — neutral range. Deviation ${deviation.toFixed(3)} from 1.0 below threshold ${threshold.toFixed(2)}.`,
      metrics: { pcr: +pcr.toFixed(3), totalPeOI, totalCeOI },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = pcr > 1.0 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviation, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `PCR (OI) at ${pcr.toFixed(3)} — ${bias === 'BULL' ? 'bullish, put writing dominance' : 'bearish, call writing heavy'}. Deviation ${deviation.toFixed(3)} exceeds threshold ${threshold.toFixed(2)}.`,
    metrics: { pcr: +pcr.toFixed(3), totalPeOI, totalCeOI },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

/**
 * VIXBot — Uses India VIX level.
 */
function computeVIX(marketData, sensitivity) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  const vixData = marketData?.['INDIA VIX'] ?? marketData?.VIX;
  if (!vixData || vixData.price == null || vixData.price === 0) {
    return neutralResult('VIXBot', sens, 'VIXBot: No India VIX data available.');
  }

  const vix = vixData.price;
  const neutralVix = 15;
  const deviationFromNeutral = Math.abs(vix - neutralVix);
  const requiredDeviation = threshold * neutralVix;

  if (deviationFromNeutral < requiredDeviation) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviationFromNeutral / requiredDeviation) * 30)),
      reason: `India VIX at ${vix.toFixed(2)} — normal range. Deviation ${deviationFromNeutral.toFixed(2)} from neutral (${neutralVix}) below required ${requiredDeviation.toFixed(2)}.`,
      metrics: { vix: +vix.toFixed(2), deviationFromNeutral: +deviationFromNeutral.toFixed(2) },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = vix > neutralVix ? 'BEAR' : 'BULL';
  const confidence = computeConfidence(deviationFromNeutral / neutralVix, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `India VIX at ${vix.toFixed(2)} — ${bias === 'BEAR' ? 'elevated fear, favor hedged strategies' : 'low volatility, favor directional bets'}. Deviation ${deviationFromNeutral.toFixed(2)} exceeds required ${requiredDeviation.toFixed(2)}.`,
    metrics: { vix: +vix.toFixed(2), deviationFromNeutral: +deviationFromNeutral.toFixed(2) },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

/**
 * IVCrushBot — Uses ATM IV vs HV comparison.
 */
function computeIVCrush(optionsChain, marketData, sensitivity) {
  const sens = sensitivity ?? 5;
  const threshold = computeThreshold(sens);

  if (!optionsChain?.strikes || optionsChain.strikes.length === 0) {
    return neutralResult('IVCrushBot', sens, 'IVCrushBot: No options chain data available.');
  }

  const nifty = marketData?.['NIFTY 50'] ?? marketData?.NIFTY;
  const currentPrice = nifty?.price ?? 0;

  if (currentPrice === 0) {
    return neutralResult('IVCrushBot', sens, 'IVCrushBot: No current price data for ATM IV calculation.');
  }

  let closestStrike = optionsChain.strikes[0];
  let minDist = Infinity;
  for (const strike of optionsChain.strikes) {
    const dist = Math.abs(strike.strike - currentPrice);
    if (dist < minDist) {
      minDist = dist;
      closestStrike = strike;
    }
  }

  const ceIV = closestStrike.ceIV ?? 0;
  const peIV = closestStrike.peIV ?? 0;
  const atmIV = (ceIV + peIV) / 2;

  if (atmIV === 0) {
    return neutralResult('IVCrushBot', sens, 'IVCrushBot: ATM IV is zero — no IV data available.');
  }

  const vixData = marketData?.['INDIA VIX'] ?? marketData?.VIX;
  const hv = vixData?.price ?? atmIV;

  const ivPremium = hv > 0 ? (atmIV - hv) / hv : 0;
  const deviation = Math.abs(ivPremium);

  if (deviation < threshold) {
    return {
      bias: 'NEUTRAL',
      strength: 'weak',
      confidence: Math.round(Math.max(10, (deviation / threshold) * 30)),
      reason: `ATM IV: ${atmIV.toFixed(1)}%, HV proxy: ${hv.toFixed(1)}%. IV premium ${(ivPremium * 100).toFixed(1)}% — within threshold ${(threshold * 100).toFixed(1)}%.`,
      metrics: { atmIV: +atmIV.toFixed(1), hv: +hv.toFixed(1), ivPremium: +(ivPremium * 100).toFixed(1) },
      sensitivityApplied: sens,
      dataSource: 'synthetic',
    };
  }

  const bias = ivPremium > 0 ? 'BULL' : 'BEAR';
  const confidence = computeConfidence(deviation, threshold);

  return {
    bias,
    strength: strengthFromConfidence(confidence),
    confidence,
    reason: `ATM IV: ${atmIV.toFixed(1)}%, HV proxy: ${hv.toFixed(1)}%. ${bias === 'BULL' ? 'IV premium — edge in selling premium, expect IV crush.' : 'IV discount — edge in buying options, expect IV expansion.'} Premium ${(ivPremium * 100).toFixed(1)}% exceeds threshold ${(threshold * 100).toFixed(1)}%.`,
    metrics: { atmIV: +atmIV.toFixed(1), hv: +hv.toFixed(1), ivPremium: +(ivPremium * 100).toFixed(1) },
    sensitivityApplied: sens,
    dataSource: 'synthetic',
  };
}

// ─── AlgoEngine Class ────────────────────────────────────────

/**
 * AlgoEngine computes signals from all 6 algo agents using real market data
 * and user-configured sensitivity settings.
 *
 * Now accepts optional dependencies for real indicator computation:
 * - technicalIndicators: module with computeAllIndicators(closes)
 * - priceSeriesStore: PriceSeriesStore instance with getCandles(symbol, interval, count)
 *
 * @typedef {{ bias: 'BULL'|'BEAR'|'NEUTRAL', strength: string, confidence: number, reason: string, metrics: Object, sensitivityApplied: number, dataSource: 'real'|'synthetic' }} AlgoSignal
 */
class AlgoEngine {
  /**
   * @param {Object} [deps] - Optional dependencies for real indicator computation
   * @param {Object} [deps.technicalIndicators] - Module with computeAllIndicators(closes)
   * @param {Object} [deps.priceSeriesStore] - PriceSeriesStore instance
   */
  constructor(deps = {}) {
    this._technicalIndicators = deps.technicalIndicators || null;
    this._priceSeriesStore = deps.priceSeriesStore || null;
  }

  /**
   * Compute signals from all algo agents.
   *
   * @param {Object} marketData - Real market data from MarketDataService (getLiveIndices result)
   * @param {Object} optionsChain - Real options chain data (getOptionsChain result, the .data portion with { strikes, timestamp })
   * @param {Object} [sensitivities] - Per-agent sensitivity values { momentum: 1-10, meanrev: 1-10, oiwatch: 1-10, pcr: 1-10, vix: 1-10, ivcrush: 1-10 }
   * @returns {Record<string, AlgoSignal>}
   */
  computeSignals(marketData, optionsChain, sensitivities = {}) {
    const defaultSens = 5;

    // Attempt to get real indicators from price series
    let indicators = null;
    if (this._priceSeriesStore && this._technicalIndicators) {
      try {
        const candles = this._priceSeriesStore.getCandles('NIFTY', '15m', 200);
        if (candles && candles.length >= 50) {
          const closes = candles.map(c => c.close);
          indicators = this._technicalIndicators.computeAllIndicators(closes);
        }
      } catch (err) {
        logger.warn({ message: 'AlgoEngine: Failed to compute real indicators, falling back to synthetic', error: err.message });
      }
    }

    const results = {
      momentum: computeMomentum(marketData, sensitivities.momentum ?? defaultSens, indicators),
      meanrev: computeMeanReversion(marketData, sensitivities.meanrev ?? defaultSens, indicators),
      oiwatch: computeOIWatch(optionsChain, sensitivities.oiwatch ?? defaultSens),
      pcr: computePCR(optionsChain, sensitivities.pcr ?? defaultSens),
      vix: computeVIX(marketData, sensitivities.vix ?? defaultSens),
      ivcrush: computeIVCrush(optionsChain, marketData, sensitivities.ivcrush ?? defaultSens),
    };

    logger.debug({
      message: 'Algo signals computed',
      agents: Object.keys(results).length,
      biases: Object.fromEntries(
        Object.entries(results).map(([k, v]) => [k, v.bias])
      ),
      dataSources: Object.fromEntries(
        Object.entries(results).map(([k, v]) => [k, v.dataSource])
      ),
    });

    return results;
  }
}

export {
  AlgoEngine,
  computeThreshold,
  computeMomentum,
  computeMeanReversion,
  computeOIWatch,
  computePCR,
  computeVIX,
  computeIVCrush,
};
export default AlgoEngine;
