/**
 * Technical Indicator Engine — Pure functions for computing EMA, RSI, MACD, Bollinger Bands.
 * All functions take close prices as oldest-first arrays (index 0 = oldest).
 * Returns null when insufficient data for any indicator.
 */

/**
 * Compute EMA from close prices.
 * Seed: SMA of first `period` values, then apply EMA formula.
 * @param {number[]} closes - Array of close prices (oldest first)
 * @param {number} period - EMA period (e.g. 9, 21, 50)
 * @returns {number|null} Current EMA value, or null if insufficient data
 */
export function computeEMA(closes, period) {
  if (!closes || closes.length < period || period < 1) {
    return null;
  }

  // Seed with SMA of first `period` values
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += closes[i];
  }
  let ema = sum / period;

  // Apply EMA formula for remaining values
  const multiplier = 2 / (period + 1);
  for (let i = period; i < closes.length; i++) {
    ema = (closes[i] - ema) * multiplier + ema;
  }

  return ema;
}

/**
 * Compute RSI using Wilder smoothing method.
 * @param {number[]} closes - Array of close prices (oldest first)
 * @param {number} period - RSI period (default 14)
 * @returns {number|null} RSI value 0-100, or null if insufficient data
 */
export function computeRSI(closes, period = 14) {
  // Need at least period + 1 values to compute period changes
  if (!closes || closes.length < period + 1 || period < 1) {
    return null;
  }

  // Compute price changes
  const changes = [];
  for (let i = 1; i < closes.length; i++) {
    changes.push(closes[i] - closes[i - 1]);
  }

  // Initialize avgGain and avgLoss from first `period` changes
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) {
      avgGain += changes[i];
    } else {
      avgLoss += Math.abs(changes[i]);
    }
  }
  avgGain /= period;
  avgLoss /= period;

  // Wilder smoothing for remaining changes
  for (let i = period; i < changes.length; i++) {
    const gain = changes[i] > 0 ? changes[i] : 0;
    const loss = changes[i] < 0 ? Math.abs(changes[i]) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) {
    return 100;
  }

  const rs = avgGain / avgLoss;
  const rsi = 100 - 100 / (1 + rs);
  return rsi;
}

/**
 * Compute MACD (12, 26, 9).
 * macdLine = EMA(12) - EMA(26)
 * signalLine = EMA(9) of macdLine series
 * histogram = macdLine - signalLine
 * @param {number[]} closes - Array of close prices (oldest first)
 * @returns {{ macd: number, signal: number, histogram: number }|null}
 */
export function computeMACD(closes) {
  // Need at least 26 values for EMA(26), plus 9-1=8 more for signal EMA(9) of MACD line
  // Minimum: 26 + 8 = 34 values
  if (!closes || closes.length < 34) {
    return null;
  }

  // Compute EMA(12) series and EMA(26) series to build MACD line series
  // We need the MACD line series starting from index 25 (when EMA26 is first available)
  // Then we need 9 values of MACD line to compute signal

  // Compute EMA(12) series starting from index 11
  let sum12 = 0;
  for (let i = 0; i < 12; i++) {
    sum12 += closes[i];
  }
  let ema12 = sum12 / 12;
  const multiplier12 = 2 / (12 + 1);

  // Compute EMA(26) series starting from index 25
  let sum26 = 0;
  for (let i = 0; i < 26; i++) {
    sum26 += closes[i];
  }
  let ema26 = sum26 / 26;
  const multiplier26 = 2 / (26 + 1);

  // Advance EMA(12) to index 25
  for (let i = 12; i < 26; i++) {
    ema12 = (closes[i] - ema12) * multiplier12 + ema12;
  }

  // Build MACD line series from index 26 onward
  const macdLine = [];
  macdLine.push(ema12 - ema26);

  for (let i = 26; i < closes.length; i++) {
    ema12 = (closes[i] - ema12) * multiplier12 + ema12;
    ema26 = (closes[i] - ema26) * multiplier26 + ema26;
    macdLine.push(ema12 - ema26);
  }

  // Need at least 9 MACD line values for signal EMA(9)
  if (macdLine.length < 9) {
    return null;
  }

  // Compute signal line as EMA(9) of MACD line
  let signalSum = 0;
  for (let i = 0; i < 9; i++) {
    signalSum += macdLine[i];
  }
  let signal = signalSum / 9;
  const multiplier9 = 2 / (9 + 1);

  for (let i = 9; i < macdLine.length; i++) {
    signal = (macdLine[i] - signal) * multiplier9 + signal;
  }

  const macd = macdLine[macdLine.length - 1];
  const histogram = macd - signal;

  return { macd, signal, histogram };
}

/**
 * Compute Bollinger Bands (20, 2).
 * middle = SMA(20), upper = middle + 2*stddev, lower = middle - 2*stddev
 * @param {number[]} closes - Array of close prices (oldest first)
 * @returns {{ upper: number, middle: number, lower: number }|null}
 */
export function computeBollingerBands(closes) {
  if (!closes || closes.length < 20) {
    return null;
  }

  // Use last 20 values for SMA and standard deviation
  const last20 = closes.slice(closes.length - 20);

  let sum = 0;
  for (let i = 0; i < 20; i++) {
    sum += last20[i];
  }
  const middle = sum / 20;

  // Compute standard deviation
  let sqDiffSum = 0;
  for (let i = 0; i < 20; i++) {
    const diff = last20[i] - middle;
    sqDiffSum += diff * diff;
  }
  const stddev = Math.sqrt(sqDiffSum / 20);

  return {
    upper: middle + 2 * stddev,
    middle,
    lower: middle - 2 * stddev,
  };
}

/**
 * Compute all indicators for a symbol.
 * @param {number[]} closes - Close prices (oldest first)
 * @returns {{ ema9: number|null, ema21: number|null, ema50: number|null, rsi14: number|null, macd: Object|null, bollingerBands: Object|null }}
 */
export function computeAllIndicators(closes) {
  return {
    ema9: computeEMA(closes, 9),
    ema21: computeEMA(closes, 21),
    ema50: computeEMA(closes, 50),
    rsi14: computeRSI(closes, 14),
    macd: computeMACD(closes),
    bollingerBands: computeBollingerBands(closes),
  };
}
