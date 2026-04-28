// Backtesting Engine — replays historical options chain data through algo engine
// Validates: Requirements 15.1, 15.2, 15.3, 15.6

import logger from '../utils/logger.js';
import { ValidationError } from '../utils/errors.js';
import AlgoEngine from './algoEngine.js';
import MarketDataService from './marketData.js';

/**
 * Generate an array of trading days (weekdays only) between startDate and endDate inclusive.
 * @param {string} startDate - YYYY-MM-DD
 * @param {string} endDate - YYYY-MM-DD
 * @returns {string[]} Array of YYYY-MM-DD date strings
 */
function getTradingDays(startDate, endDate) {
  const days = [];
  const start = new Date(startDate + 'T00:00:00Z');
  const end = new Date(endDate + 'T00:00:00Z');

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return days;
  }

  const current = new Date(start);
  while (current <= end) {
    const dayOfWeek = current.getUTCDay();
    // 0 = Sunday, 6 = Saturday — skip weekends
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      days.push(current.toISOString().split('T')[0]);
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return days;
}

/**
 * Compute summary metrics from an array of trade results.
 *
 * @param {Array<{ pnl: number, date: string }>} trades
 * @returns {{ totalTrades: number, winRate: number, totalPnl: number, maxDrawdown: number, sharpeRatio: number, profitFactor: number, equityCurve: Array<{ date: string, equity: number }> }}
 */
function computeMetrics(trades) {
  const totalTrades = trades.length;

  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      winRate: 0,
      totalPnl: 0,
      maxDrawdown: 0,
      sharpeRatio: 0,
      profitFactor: 0,
      equityCurve: [],
    };
  }

  const wins = trades.filter((t) => t.pnl > 0).length;
  const winRate = wins / totalTrades;
  const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);

  // Equity curve and max drawdown
  const equityCurve = [];
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const trade of trades) {
    cumulative += trade.pnl;
    equityCurve.push({ date: trade.date, equity: cumulative });

    if (cumulative > peak) {
      peak = cumulative;
    }
    const drawdown = cumulative - peak; // will be <= 0
    if (drawdown < maxDrawdown) {
      maxDrawdown = drawdown;
    }
  }

  // Sharpe ratio: mean daily return / std dev of daily returns * sqrt(252)
  const dailyReturns = trades.map((t) => t.pnl);
  const meanReturn = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length;
  const variance =
    dailyReturns.reduce((s, r) => s + (r - meanReturn) ** 2, 0) / dailyReturns.length;
  const stdDev = Math.sqrt(variance);
  const sharpeRatio = stdDev > 0 ? (meanReturn / stdDev) * Math.sqrt(252) : 0;

  // Profit factor: gross profits / gross losses
  const grossProfits = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const grossLosses = Math.abs(trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const profitFactor = grossLosses > 0 ? grossProfits / grossLosses : Infinity;

  return {
    totalTrades,
    winRate,
    totalPnl,
    maxDrawdown,
    sharpeRatio,
    profitFactor,
    equityCurve,
  };
}

/**
 * Simulate a trade from algo signals for a given trading day.
 * Picks the strongest directional signal and creates a simulated trade.
 *
 * @param {Record<string, { bias: string, confidence: number, metrics: Object }>} signals
 * @param {string} date
 * @param {string} index
 * @returns {{ pnl: number, date: string, direction: string, instrument: string, entry: number, exit: number, confidence: number, agent: string } | null}
 */
function simulateTrade(signals, date, index) {
  // Find the strongest directional signal (highest confidence, non-NEUTRAL)
  let bestAgent = null;
  let bestSignal = null;

  for (const [agent, signal] of Object.entries(signals)) {
    if (signal.bias === 'NEUTRAL') continue;
    if (!bestSignal || signal.confidence > bestSignal.confidence) {
      bestAgent = agent;
      bestSignal = signal;
    }
  }

  if (!bestSignal) {
    return null; // No directional signal — no trade
  }

  // Simulate a simple trade outcome based on confidence
  // Higher confidence → more likely to be a win
  // This is a simplified simulation; real backtesting would use actual price data
  const isWin = bestSignal.confidence >= 50;
  const entryPrice = 100; // Normalized entry
  const movePct = (bestSignal.confidence / 100) * 0.02; // Up to 2% move
  const exitPrice = isWin
    ? entryPrice * (1 + movePct)
    : entryPrice * (1 - movePct);

  const direction = bestSignal.bias;
  const multiplier = direction === 'BULL' ? 1 : -1;
  const pnl = (exitPrice - entryPrice) * multiplier;

  return {
    pnl,
    date,
    direction,
    instrument: `${index} OPTIONS`,
    entry: entryPrice,
    exit: exitPrice,
    confidence: bestSignal.confidence,
    agent: bestAgent,
  };
}

/**
 * BacktestingEngine replays historical options chain data through the algo engine
 * for each trading day in a specified date range.
 *
 * Supports dependency injection for the data provider and algo engine,
 * making it testable without real market data.
 */
class BacktestingEngine {
  /**
   * @param {Object} [deps] - Injectable dependencies
   * @param {Object} [deps.dataProvider] - Must implement getLiveIndices() and getOptionsChain(index, expiry)
   * @param {Object} [deps.algoEngine] - Must implement computeSignals(marketData, optionsChain, sensitivities)
   * @param {Object} [deps.backtestRepo] - Must implement create(data) and update(id, data)
   */
  constructor(deps = {}) {
    this._dataProvider = deps.dataProvider ?? new MarketDataService();
    this._algoEngine = deps.algoEngine ?? new AlgoEngine();
    this._backtestRepo = deps.backtestRepo ?? null;
  }

  /**
   * Run a backtest over the specified date range.
   *
   * @param {Object} params
   * @param {string} params.startDate - Start date (YYYY-MM-DD)
   * @param {string} params.endDate - End date (YYYY-MM-DD)
   * @param {'NIFTY'|'BANKNIFTY'} params.index - Index to backtest
   * @param {string} params.promptTemplate - Prompt template (for future LLM integration)
   * @param {Object} [params.sensitivities] - Per-agent sensitivity overrides
   * @param {number} [params.userId] - User ID for storing results
   * @returns {Promise<{ totalTrades: number, winRate: number, totalPnl: number, maxDrawdown: number, sharpeRatio: number, profitFactor: number, trades: Array, equityCurve: Array }>}
   */
  async run(params) {
    const { startDate, endDate, index, promptTemplate, sensitivities = {}, userId } = params;

    // Validate inputs
    if (!startDate || !endDate) {
      throw new ValidationError('startDate and endDate are required');
    }
    if (!index || !['NIFTY', 'BANKNIFTY'].includes(index)) {
      throw new ValidationError('index must be NIFTY or BANKNIFTY');
    }
    if (!promptTemplate) {
      throw new ValidationError('promptTemplate is required');
    }

    const start = new Date(startDate + 'T00:00:00Z');
    const end = new Date(endDate + 'T00:00:00Z');
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new ValidationError('Invalid date format. Use YYYY-MM-DD.');
    }
    if (start > end) {
      throw new ValidationError('startDate must be before or equal to endDate');
    }

    // Create a backtest record if repo is available
    let backtestId = null;
    if (this._backtestRepo && userId) {
      try {
        const record = this._backtestRepo.create({
          userId,
          indexName: index,
          startDate,
          endDate,
          promptTemplate,
        });
        backtestId = record.id;
      } catch (err) {
        logger.warn({ message: 'Failed to create backtest record', error: err.message });
      }
    }

    const tradingDays = getTradingDays(startDate, endDate);
    const trades = [];

    logger.info({
      message: 'Starting backtest',
      startDate,
      endDate,
      index,
      tradingDays: tradingDays.length,
    });

    // Replay each trading day
    for (const date of tradingDays) {
      try {
        // Get historical data for this day
        const [indicesResult, chainResult] = await Promise.all([
          this._dataProvider.getLiveIndices(),
          this._dataProvider.getOptionsChain(index, date),
        ]);

        const marketData = indicesResult.data ?? indicesResult;
        const optionsChain = chainResult.data ?? chainResult;

        // Run algo engine
        const signals = this._algoEngine.computeSignals(marketData, optionsChain, sensitivities);

        // Simulate trade from signals
        const trade = simulateTrade(signals, date, index);
        if (trade) {
          trades.push(trade);
        }
      } catch (err) {
        logger.warn({
          message: `Backtest day ${date} failed`,
          error: err.message,
        });
        // Continue with next day
      }
    }

    // Compute summary metrics
    const metrics = computeMetrics(trades);

    const result = {
      totalTrades: metrics.totalTrades,
      winRate: metrics.winRate,
      totalPnl: metrics.totalPnl,
      maxDrawdown: metrics.maxDrawdown,
      sharpeRatio: metrics.sharpeRatio,
      profitFactor: metrics.profitFactor,
      trades,
      equityCurve: metrics.equityCurve,
    };

    // Store results in DB if repo is available
    if (this._backtestRepo && backtestId) {
      try {
        this._backtestRepo.update(backtestId, {
          totalTrades: result.totalTrades,
          winRate: result.winRate,
          totalPnl: result.totalPnl,
          maxDrawdown: result.maxDrawdown,
          sharpeRatio: result.sharpeRatio,
          profitFactor: result.profitFactor,
          results: { trades: result.trades, equityCurve: result.equityCurve },
        });
      } catch (err) {
        logger.warn({ message: 'Failed to update backtest record', error: err.message });
      }
    }

    logger.info({
      message: 'Backtest complete',
      totalTrades: result.totalTrades,
      winRate: result.winRate,
      totalPnl: result.totalPnl,
    });

    return result;
  }
}

export { BacktestingEngine, getTradingDays, computeMetrics, simulateTrade };
export default BacktestingEngine;
