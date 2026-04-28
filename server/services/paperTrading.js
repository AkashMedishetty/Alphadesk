// Paper Trading Service — auto-close trades on target/SL using real market prices
// Validates: Requirements 11.1, 11.2, 11.3, 11.4

import { calculateCharges } from './brokers/paperBroker.js';
import logger from '../utils/logger.js';

/** Round to 2 decimal places. */
function round(n) {
  return Math.round(n * 100) / 100;
}

/**
 * Determine the underlying index from an instrument name.
 * E.g. "NIFTY 23100 CE" → "NIFTY", "BANKNIFTY 49000 PE" → "BANKNIFTY"
 *
 * @param {string} instrument
 * @returns {'NIFTY'|'BANKNIFTY'|null}
 */
function resolveIndex(instrument) {
  if (!instrument) return null;
  const upper = instrument.toUpperCase();
  if (upper.startsWith('BANKNIFTY') || upper.startsWith('BANK NIFTY')) return 'BANKNIFTY';
  if (upper.startsWith('NIFTY')) return 'NIFTY';
  return null;
}

/**
 * Extract the option type (CE/PE) and strike from an instrument name.
 * E.g. "NIFTY 23100 CE" → { strike: 23100, optionType: 'CE' }
 *
 * @param {string} instrument
 * @returns {{ strike: number, optionType: string }|null}
 */
function parseInstrument(instrument) {
  if (!instrument) return null;
  // Match patterns like "NIFTY 23100 CE", "BANKNIFTY 49000 PE"
  const match = instrument.match(/(\d+)\s*(CE|PE)$/i);
  if (!match) return null;
  return { strike: parseInt(match[1], 10), optionType: match[2].toUpperCase() };
}

/**
 * PaperTradingService monitors open paper trades and auto-closes them
 * when the current market price hits the target or stop-loss.
 *
 * Dependencies are injected via the constructor for testability.
 */
class PaperTradingService {
  /**
   * @param {Object} deps
   * @param {import('./marketData.js').MarketDataService} deps.marketDataService
   * @param {import('./notifications.js').NotificationService} deps.notificationService
   * @param {Object} deps.tradeRepo — tradeRepo module (findByUser, update)
   */
  constructor({ marketDataService, notificationService, tradeRepo }) {
    this.marketDataService = marketDataService;
    this.notificationService = notificationService;
    this.tradeRepo = tradeRepo;
  }

  /**
   * Check all open paper trades for a user and auto-close any that hit
   * their target or stop-loss based on current market prices.
   *
   * @param {number} userId
   * @returns {Promise<Array<Object>>} Array of trades that were closed
   */
  async checkAndCloseTrades(userId) {
    const closedTrades = [];

    // 1. Fetch all open trades for the user
    const { items: openTrades } = this.tradeRepo.findByUser(userId, {
      status: 'OPEN',
      pageSize: 1000,
    });

    if (openTrades.length === 0) return closedTrades;

    // 2. Get current market prices
    const optionsData = await this._getOptionsPrices(openTrades);

    // 3. Check each trade against current prices
    for (const trade of openTrades) {
      if (trade.target == null && trade.stopLoss == null) continue;

      const currentPrice = this._getCurrentPrice(trade, optionsData);
      if (currentPrice == null) continue;

      const closeResult = this._evaluateClose(trade, currentPrice);
      if (!closeResult) continue;

      // 4. Close the trade
      try {
        const closedTrade = this._closeTrade(trade, currentPrice, closeResult.status);
        closedTrades.push(closedTrade);

        // 5. Send notification
        await this._sendCloseNotification(userId, closedTrade, closeResult.status);
      } catch (err) {
        logger.error({
          message: `Failed to auto-close trade ${trade.id}`,
          error: err.message,
        });
      }
    }

    return closedTrades;
  }

  /**
   * Fetch options chain data for the indices referenced by the open trades.
   *
   * @param {Array<Object>} trades
   * @returns {Promise<Map<string, Object>>} Map of "INDEX" → options chain data
   * @private
   */
  async _getOptionsPrices(trades) {
    const indices = new Set();
    for (const trade of trades) {
      const idx = resolveIndex(trade.instrument);
      if (idx) indices.add(idx);
    }

    /** @type {Map<string, Object>} */
    const optionsData = new Map();

    for (const index of indices) {
      try {
        // Fetch options chain without a specific expiry to get the nearest one
        const result = await this.marketDataService.getOptionsChain(index, '');
        optionsData.set(index, result.data);
      } catch (err) {
        logger.warn({
          message: `Failed to fetch options chain for ${index}`,
          error: err.message,
        });
      }
    }

    return optionsData;
  }

  /**
   * Look up the current LTP for a trade's instrument from the options chain data.
   *
   * @param {Object} trade
   * @param {Map<string, Object>} optionsData
   * @returns {number|null}
   * @private
   */
  _getCurrentPrice(trade, optionsData) {
    const index = resolveIndex(trade.instrument);
    if (!index) return null;

    const chain = optionsData.get(index);
    if (!chain || !chain.strikes) return null;

    const parsed = parseInstrument(trade.instrument);
    if (!parsed) return null;

    const strikeData = chain.strikes.find((s) => s.strike === parsed.strike);
    if (!strikeData) return null;

    return parsed.optionType === 'CE' ? strikeData.ceLTP : strikeData.peLTP;
  }

  /**
   * Determine whether a trade should be closed based on current price.
   *
   * For BUY trades:
   *   - Target hit when currentPrice >= target
   *   - SL hit when currentPrice <= stopLoss
   *
   * For SELL trades:
   *   - Target hit when currentPrice <= target
   *   - SL hit when currentPrice >= stopLoss
   *
   * @param {Object} trade
   * @param {number} currentPrice
   * @returns {{ status: 'WIN'|'LOSS' }|null}
   * @private
   */
  _evaluateClose(trade, currentPrice) {
    const action = trade.action?.toUpperCase();

    if (action === 'BUY') {
      if (trade.target != null && currentPrice >= trade.target) {
        return { status: 'WIN' };
      }
      if (trade.stopLoss != null && currentPrice <= trade.stopLoss) {
        return { status: 'LOSS' };
      }
    } else if (action === 'SELL') {
      if (trade.target != null && currentPrice <= trade.target) {
        return { status: 'WIN' };
      }
      if (trade.stopLoss != null && currentPrice >= trade.stopLoss) {
        return { status: 'LOSS' };
      }
    }

    return null;
  }

  /**
   * Close a trade: calculate exit charges, gross P&L, net P&L, and update the record.
   *
   * @param {Object} trade
   * @param {number} exitPrice
   * @param {'WIN'|'LOSS'} status
   * @returns {Object} The updated trade record
   * @private
   */
  _closeTrade(trade, exitPrice, status) {
    const qty = trade.lots * trade.lotSize;

    // Calculate exit charges (exit is the opposite action)
    const exitAction = trade.action === 'BUY' ? 'SELL' : 'BUY';
    const exitCharges = calculateCharges({
      action: exitAction,
      price: exitPrice,
      qty,
    });

    // Gross P&L
    let grossPnl;
    if (trade.action === 'BUY') {
      grossPnl = (exitPrice - trade.entry) * qty;
    } else {
      grossPnl = (trade.entry - exitPrice) * qty;
    }
    grossPnl = round(grossPnl);

    // Entry charges are already stored on the trade
    const entryCharges =
      (trade.brokerage ?? 0) +
      (trade.stt ?? 0) +
      (trade.transactionCharges ?? 0) +
      (trade.gst ?? 0) +
      (trade.sebiFee ?? 0) +
      (trade.stampDuty ?? 0);

    const netPnl = round(grossPnl - entryCharges - exitCharges.totalCharges);

    // Update the trade in the repository
    const updatedTrade = this.tradeRepo.update(trade.id, {
      exitPrice,
      grossPnl,
      brokerage: round((trade.brokerage ?? 0) + exitCharges.brokerage),
      stt: round((trade.stt ?? 0) + exitCharges.stt),
      transactionCharges: round((trade.transactionCharges ?? 0) + exitCharges.transactionCharges),
      gst: round((trade.gst ?? 0) + exitCharges.gst),
      sebiFee: round((trade.sebiFee ?? 0) + exitCharges.sebiFee),
      stampDuty: round((trade.stampDuty ?? 0) + exitCharges.stampDuty),
      netPnl,
      status,
      closedAt: new Date().toISOString(),
    });

    return updatedTrade;
  }

  /**
   * Send a notification when a trade is auto-closed.
   *
   * @param {number} userId
   * @param {Object} trade
   * @param {'WIN'|'LOSS'} status
   * @private
   */
  async _sendCloseNotification(userId, trade, status) {
    try {
      const emoji = status === 'WIN' ? '🎯' : '🛑';
      const label = status === 'WIN' ? 'Target hit' : 'Stop-loss hit';
      const pnlStr = trade.netPnl >= 0 ? `+₹${trade.netPnl}` : `-₹${Math.abs(trade.netPnl)}`;

      await this.notificationService.send(userId, {
        title: `${emoji} ${label}: ${trade.instrument}`,
        body: `Exit ₹${trade.exitPrice} | Net P&L: ${pnlStr}`,
        type: 'trade',
      });
    } catch (err) {
      // Notification failure is non-fatal
      logger.warn({
        message: `Failed to send auto-close notification for trade ${trade.id}`,
        error: err.message,
      });
    }
  }
}

export { PaperTradingService, resolveIndex, parseInstrument };
export default PaperTradingService;
