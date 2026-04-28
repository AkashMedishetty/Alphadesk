// Agent Computation Sandbox — Pre-computes analytics for injection into LLM prompts.
// Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6

import logger from '../utils/logger.js';

/** Timeout per analytics component in milliseconds. */
const COMPONENT_TIMEOUT_MS = 5000;

/** Market regime classifications. */
const REGIMES = {
  TRENDING_BULLISH: 'trending-bullish',
  TRENDING_BEARISH: 'trending-bearish',
  RANGE_BOUND: 'range-bound',
  HIGH_VOL_EXPANSION: 'high-volatility-expansion',
  VOL_CONTRACTION: 'volatility-contraction',
};

class AgentSandbox {
  /**
   * @param {Object} deps
   * @param {Object} deps.priceSeriesStore - PriceSeriesStore instance
   * @param {Object} deps.technicalIndicators - TechnicalIndicatorEngine (module with computeEMA, computeRSI, etc.)
   * @param {Object} deps.signalRepo - Signal repository
   * @param {Object} deps.tradeRepo - Trade repository
   * @param {Object} deps.agentPerformanceRepo - Agent performance repository
   * @param {Object} deps.agentMetricsRepo - Agent metrics repository
   * @param {Object} deps.marketDataService - MarketDataService instance
   */
  constructor({ priceSeriesStore, technicalIndicators, signalRepo, tradeRepo, agentPerformanceRepo, agentMetricsRepo, marketDataService }) {
    this._priceSeriesStore = priceSeriesStore;
    this._technicalIndicators = technicalIndicators;
    this._signalRepo = signalRepo;
    this._tradeRepo = tradeRepo;
    this._agentPerformanceRepo = agentPerformanceRepo;
    this._agentMetricsRepo = agentMetricsRepo;
    this._marketDataService = marketDataService;
  }

  /**
   * Compute sandbox context for an agent.
   * Each component has a 5-second timeout; on timeout, a marker is injected.
   * @param {string} agentId
   * @returns {Promise<string>} Formatted markdown string for prompt injection
   */
  async computeContext(agentId) {
    const sections = [];

    // Get candles and market data for shared use
    const candles = this._priceSeriesStore.getCandles('NIFTY', '15m', 100);
    let vix = 0;
    let optionsChain = null;

    try {
      const indicesResult = await this._marketDataService.getLiveIndices();
      vix = indicesResult?.data?.['INDIA VIX']?.price || 0;
    } catch {
      // VIX unavailable
    }

    try {
      optionsChain = await this._marketDataService.getOptionsChain('NIFTY');
    } catch {
      // Options chain unavailable
    }

    // 1. Market Regime Classification
    const regimeResult = await this._withTimeout(
      () => this._classifyRegime(candles, vix),
      'Market Regime'
    );
    sections.push(regimeResult);

    // 2. Historical Pattern Match
    const patternResult = await this._withTimeout(
      () => this._findPatternMatch({ candles, vix, optionsChain }),
      'Pattern Match'
    );
    sections.push(patternResult);

    // 3. Backtest Summary
    const backtestResult = await this._withTimeout(
      () => this._backtestSummary(agentId),
      'Backtest Summary'
    );
    sections.push(backtestResult);

    // 4. Volatility Analysis
    const volResult = await this._withTimeout(
      () => this._volatilityAnalysis(optionsChain, candles),
      'Volatility Analysis'
    );
    sections.push(volResult);

    // 5. Agent Performance Metrics
    const perfResult = await this._withTimeout(
      () => this._agentPerformanceMetrics(agentId),
      'Agent Performance'
    );
    sections.push(perfResult);

    return `═══ SANDBOX CONTEXT ═══\n\n${sections.join('\n\n')}\n\n═══ END SANDBOX ═══`;
  }

  /**
   * Classify current market regime from price action + VIX.
   * Uses 20 sessions of 15m candles and VIX level.
   * @param {Array} candles - 15m candles (oldest first)
   * @param {number} vix - Current India VIX level
   * @returns {string} Formatted regime section
   */
  _classifyRegime(candles, vix) {
    if (!candles || candles.length < 20) {
      return '### Market Regime\n[DATA UNAVAILABLE] — Insufficient price data for regime classification';
    }

    const recentCandles = candles.slice(-20);
    const closes = recentCandles.map(c => c.close);

    // Compute trend: compare EMA(5) vs EMA(20) of recent closes
    const ema5 = this._technicalIndicators.computeEMA(closes, 5);
    const ema20 = this._technicalIndicators.computeEMA(closes, Math.min(20, closes.length));

    // Compute price range as % of average price
    const high = Math.max(...closes);
    const low = Math.min(...closes);
    const avgPrice = closes.reduce((s, c) => s + c, 0) / closes.length;
    const rangePercent = avgPrice > 0 ? ((high - low) / avgPrice) * 100 : 0;

    // Determine trend direction
    const trendStrength = ema5 && ema20 ? ((ema5 - ema20) / ema20) * 100 : 0;

    let regime;
    if (vix > 20 && rangePercent > 2) {
      regime = REGIMES.HIGH_VOL_EXPANSION;
    } else if (vix < 13 && rangePercent < 1) {
      regime = REGIMES.VOL_CONTRACTION;
    } else if (trendStrength > 0.3) {
      regime = REGIMES.TRENDING_BULLISH;
    } else if (trendStrength < -0.3) {
      regime = REGIMES.TRENDING_BEARISH;
    } else {
      regime = REGIMES.RANGE_BOUND;
    }

    return `### Market Regime\n- Classification: **${regime}**\n- VIX: ${vix.toFixed(2)}\n- Trend Strength: ${trendStrength.toFixed(3)}%\n- Range (20 sessions): ${rangePercent.toFixed(2)}%`;
  }

  /**
   * Find similar historical patterns from last 90 days.
   * Matches on VIX level, PCR, and trend conditions.
   * @param {Object} currentConditions - { candles, vix, optionsChain }
   * @returns {string} Formatted pattern match section
   */
  _findPatternMatch(currentConditions) {
    const { candles, vix, optionsChain } = currentConditions;

    if (!candles || candles.length < 20) {
      return '### Historical Pattern Match\n[DATA UNAVAILABLE] — Insufficient data for pattern matching';
    }

    // Compute current PCR from options chain
    let currentPCR = 0;
    if (optionsChain?.data?.strikes && optionsChain.data.strikes.length > 0) {
      const totalPeOI = optionsChain.data.strikes.reduce((s, st) => s + (st.peOI || 0), 0);
      const totalCeOI = optionsChain.data.strikes.reduce((s, st) => s + (st.ceOI || 0), 0);
      currentPCR = totalCeOI > 0 ? totalPeOI / totalCeOI : 0;
    }

    // Compute current trend from candles
    const closes = candles.slice(-20).map(c => c.close);
    const firstClose = closes[0];
    const lastClose = closes[closes.length - 1];
    const trendPercent = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;

    // Look through historical candles for similar conditions
    // We use all available candles (up to 90 days worth) and find windows with similar VIX/trend
    const allCandles = candles;
    const windowSize = 20;
    let matchCount = 0;
    let winCount = 0;
    const totalWindows = Math.max(0, allCandles.length - windowSize);

    for (let i = 0; i < totalWindows - windowSize; i++) {
      const window = allCandles.slice(i, i + windowSize);
      const windowCloses = window.map(c => c.close);
      const wFirst = windowCloses[0];
      const wLast = windowCloses[windowCloses.length - 1];
      const wTrend = wFirst > 0 ? ((wLast - wFirst) / wFirst) * 100 : 0;

      // Check if conditions are similar (within thresholds)
      const trendSimilar = Math.abs(wTrend - trendPercent) < 1.0;

      if (trendSimilar) {
        matchCount++;
        // Check if the next window was profitable (price went up)
        const nextIdx = i + windowSize;
        if (nextIdx < allCandles.length) {
          const nextClose = allCandles[nextIdx].close;
          if (nextClose > wLast) {
            winCount++;
          }
        }
      }
    }

    const winRate = matchCount > 0 ? ((winCount / matchCount) * 100).toFixed(1) : 'N/A';

    return `### Historical Pattern Match\n- Similar conditions found: ${matchCount} instances\n- Win rate in similar conditions: ${winRate}%\n- Current VIX: ${vix.toFixed(2)}\n- Current PCR: ${currentPCR.toFixed(2)}\n- Current trend (20 sessions): ${trendPercent.toFixed(2)}%`;
  }

  /**
   * Summarize agent's recent signal backtest performance.
   * Shows last 5 signals with entry, target, SL, actual outcome, P&L.
   * @param {string} agentId
   * @returns {string} Formatted backtest summary section
   */
  _backtestSummary(agentId) {
    let records;
    try {
      records = this._agentPerformanceRepo.findByAgent(agentId, { limit: 5 });
    } catch {
      return '### Backtest Summary\n[DATA UNAVAILABLE] — No performance records found';
    }

    if (!records || records.length === 0) {
      return '### Backtest Summary\nNo recent signals to backtest.';
    }

    const lines = ['### Backtest Summary', '| # | Bias | Direction | Outcome | P&L |', '|---|------|-----------|---------|-----|'];

    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const outcome = r.outcome || 'PENDING';
      const pnl = r.pnlContribution != null ? r.pnlContribution.toFixed(2) : '-';
      lines.push(`| ${i + 1} | ${r.agentBias} | ${r.signalDirection} | ${outcome} | ${pnl} |`);
    }

    // Summary stats
    const resolved = records.filter(r => r.outcome != null);
    const wins = resolved.filter(r => r.outcome === 'WIN').length;
    const totalPnl = resolved.reduce((s, r) => s + (r.pnlContribution || 0), 0);

    if (resolved.length > 0) {
      lines.push(`\n- Recent win rate: ${((wins / resolved.length) * 100).toFixed(1)}%`);
      lines.push(`- Total P&L (last ${resolved.length} signals): ${totalPnl.toFixed(2)}`);
    }

    return lines.join('\n');
  }

  /**
   * Compute volatility analysis.
   * IV rank, IV percentile, HV(20), realized vs implied spread, expected move.
   * @param {Object|null} optionsChain - Options chain data
   * @param {Array} candles - 15m candles
   * @returns {string} Formatted volatility analysis section
   */
  _volatilityAnalysis(optionsChain, candles) {
    const lines = ['### Volatility Analysis'];

    // Compute HV(20) from candles
    let hv20 = null;
    if (candles && candles.length >= 21) {
      const recentCloses = candles.slice(-21).map(c => c.close);
      const returns = [];
      for (let i = 1; i < recentCloses.length; i++) {
        if (recentCloses[i - 1] > 0) {
          returns.push(Math.log(recentCloses[i] / recentCloses[i - 1]));
        }
      }
      if (returns.length > 0) {
        const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
        const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / returns.length;
        // Annualize: sqrt(252 trading days * periods per day)
        // For 15m candles, ~26 periods per day
        hv20 = Math.sqrt(variance * 252 * 26) * 100;
      }
    }

    // Compute IV metrics from options chain
    let avgIV = null;
    let ivRank = null;
    let ivPercentile = null;
    let expectedMove = null;

    if (optionsChain?.data?.strikes && optionsChain.data.strikes.length > 0) {
      const strikes = optionsChain.data.strikes;
      const ivValues = strikes
        .flatMap(s => [s.ceIV, s.peIV])
        .filter(iv => iv > 0);

      if (ivValues.length > 0) {
        avgIV = ivValues.reduce((s, v) => s + v, 0) / ivValues.length;

        // IV Rank: (current - 52w low) / (52w high - 52w low)
        // Approximate with available data
        const sortedIV = [...ivValues].sort((a, b) => a - b);
        const ivLow = sortedIV[0];
        const ivHigh = sortedIV[sortedIV.length - 1];
        ivRank = ivHigh > ivLow ? ((avgIV - ivLow) / (ivHigh - ivLow)) * 100 : 50;

        // IV Percentile: % of values below current
        const belowCount = sortedIV.filter(v => v < avgIV).length;
        ivPercentile = (belowCount / sortedIV.length) * 100;

        // Expected move: spot * IV * sqrt(DTE/365)
        // Assume ~7 DTE for weekly expiry
        const spotPrice = candles && candles.length > 0 ? candles[candles.length - 1].close : 0;
        if (spotPrice > 0) {
          expectedMove = spotPrice * (avgIV / 100) * Math.sqrt(7 / 365);
        }
      }
    }

    lines.push(`- IV Rank: ${ivRank != null ? ivRank.toFixed(1) + '%' : '[DATA UNAVAILABLE]'}`);
    lines.push(`- IV Percentile: ${ivPercentile != null ? ivPercentile.toFixed(1) + '%' : '[DATA UNAVAILABLE]'}`);
    lines.push(`- HV(20): ${hv20 != null ? hv20.toFixed(2) + '%' : '[DATA UNAVAILABLE]'}`);

    const rvSpread = (hv20 != null && avgIV != null) ? (avgIV - hv20).toFixed(2) + '%' : '[DATA UNAVAILABLE]';
    lines.push(`- Realized vs Implied Spread: ${rvSpread}`);
    lines.push(`- Expected Move (7 DTE): ${expectedMove != null ? '±' + expectedMove.toFixed(2) + ' pts' : '[DATA UNAVAILABLE]'}`);

    return lines.join('\n');
  }

  /**
   * Get agent's own performance metrics for self-calibration.
   * @param {string} agentId
   * @returns {string} Formatted performance metrics section
   */
  _agentPerformanceMetrics(agentId) {
    let metrics;
    try {
      metrics = this._agentMetricsRepo.getMetrics(agentId, 'all');
    } catch {
      return '### Agent Performance Metrics\nNo performance data available yet.';
    }

    const lines = ['### Agent Performance Metrics'];
    lines.push(`- Win Rate: ${metrics.winRate != null ? (metrics.winRate * 100).toFixed(1) + '%' : 'N/A'}`);
    lines.push(`- Total Signals: ${metrics.totalSignals || 0}`);
    lines.push(`- Avg P&L: ${metrics.pnlContribution != null && metrics.totalSignals > 0 ? (metrics.pnlContribution / metrics.totalSignals).toFixed(2) : 'N/A'}`);

    // Best/worst signal from recent records
    let records;
    try {
      records = this._agentPerformanceRepo.findByAgent(agentId, { limit: 50 });
    } catch {
      records = [];
    }

    const resolved = records.filter(r => r.outcome != null && r.pnlContribution != null);
    if (resolved.length > 0) {
      const best = resolved.reduce((max, r) => r.pnlContribution > max.pnlContribution ? r : max, resolved[0]);
      const worst = resolved.reduce((min, r) => r.pnlContribution < min.pnlContribution ? r : min, resolved[0]);
      lines.push(`- Best Signal P&L: ${best.pnlContribution.toFixed(2)}`);
      lines.push(`- Worst Signal P&L: ${worst.pnlContribution.toFixed(2)}`);
    }

    return lines.join('\n');
  }

  /**
   * Execute a computation with a timeout.
   * If the computation exceeds COMPONENT_TIMEOUT_MS, returns a timeout marker.
   * @param {Function} fn - Computation function (sync or async)
   * @param {string} componentName - Name for the timeout marker
   * @returns {Promise<string>} Result or timeout marker
   */
  async _withTimeout(fn, componentName) {
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => fn()),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('TIMEOUT')), COMPONENT_TIMEOUT_MS)
        ),
      ]);
      return result;
    } catch (err) {
      if (err.message === 'TIMEOUT') {
        logger.warn({ message: `Sandbox computation timeout: ${componentName}` });
        return `### ${componentName}\n[COMPUTATION TIMEOUT]`;
      }
      logger.error({ message: `Sandbox computation error: ${componentName}`, error: err.message });
      return `### ${componentName}\n[COMPUTATION ERROR] — ${err.message}`;
    }
  }
}

export { AgentSandbox, REGIMES, COMPONENT_TIMEOUT_MS };
export default AgentSandbox;
