// Paper trading broker adapter backed by SQLite via tradeRepo.
// Implements the BrokerAdapter interface with realistic charge calculation.
// Validates: Requirements 12.2, 11.4

import { BrokerAdapter } from './brokerAdapter.js';
import * as tradeRepo from '../../db/repositories/tradeRepo.js';
import { NotFoundError } from '../../utils/errors.js';

/**
 * Calculate realistic brokerage and statutory charges per NSE fee schedule.
 *
 * @param {Object} params
 * @param {string} params.action   - 'BUY' or 'SELL'
 * @param {number} params.price    - execution price per unit
 * @param {number} params.qty      - total quantity (lots × lotSize)
 * @returns {{ brokerage: number, stt: number, transactionCharges: number, gst: number, sebiFee: number, stampDuty: number, totalCharges: number }}
 */
export function calculateCharges({ action, price, qty }) {
  const turnover = price * qty;

  // Brokerage: ₹20 per order (flat)
  const brokerage = 20;

  // STT: 0.0125% of sell-side turnover for options
  const stt = action === 'SELL' ? turnover * 0.000125 : 0;

  // Transaction charges: 0.053% of turnover (NSE)
  const transactionCharges = turnover * 0.00053;

  // GST: 18% of (brokerage + transaction charges)
  const gst = (brokerage + transactionCharges) * 0.18;

  // SEBI fee: ₹10 per crore of turnover
  const sebiFee = (turnover / 10000000) * 10;

  // Stamp duty: 0.003% of buy-side turnover
  const stampDuty = action === 'BUY' ? turnover * 0.00003 : 0;

  const totalCharges = brokerage + stt + transactionCharges + gst + sebiFee + stampDuty;

  return {
    brokerage: round(brokerage),
    stt: round(stt),
    transactionCharges: round(transactionCharges),
    gst: round(gst),
    sebiFee: round(sebiFee),
    stampDuty: round(stampDuty),
    totalCharges: round(totalCharges),
  };
}

/** Round to 2 decimal places. */
function round(n) {
  return Math.round(n * 100) / 100;
}

class PaperBrokerAdapter extends BrokerAdapter {
  /**
   * @param {number} userId - The user ID for paper trades
   */
  constructor(userId) {
    super();
    this.userId = userId;
  }

  /**
   * Place a paper order — creates a trade record via tradeRepo.
   * @param {Object} order
   * @param {string} order.instrument
   * @param {string} order.direction - 'BULL' or 'BEAR'
   * @param {string} order.action - 'BUY' or 'SELL'
   * @param {number} order.lots
   * @param {number} order.lotSize
   * @param {number} order.entry
   * @param {number} [order.target]
   * @param {number} [order.stopLoss]
   * @param {string} [order.signalId]
   * @returns {Promise<{ orderId: string, status: string }>}
   */
  async placeOrder(order) {
    const qty = order.lots * order.lotSize;
    const charges = calculateCharges({
      action: order.action,
      price: order.entry,
      qty,
    });

    const trade = tradeRepo.create({
      userId: this.userId,
      signalId: order.signalId ?? null,
      instrument: order.instrument,
      direction: order.direction,
      action: order.action,
      lots: order.lots,
      lotSize: order.lotSize,
      entry: order.entry,
      target: order.target ?? null,
      stopLoss: order.stopLoss ?? null,
      brokerage: charges.brokerage,
      stt: charges.stt,
      transactionCharges: charges.transactionCharges,
      gst: charges.gst,
      sebiFee: charges.sebiFee,
      stampDuty: charges.stampDuty,
      status: 'OPEN',
      broker: 'paper',
    });

    return { orderId: trade.id, status: 'OPEN' };
  }

  /**
   * Cancel a paper order — removes the trade if it is still OPEN.
   * @param {string} orderId
   * @returns {Promise<{ status: string }>}
   */
  async cancelOrder(orderId) {
    const trade = tradeRepo.findById(orderId);

    if (trade.status !== 'OPEN') {
      return { status: 'ALREADY_CLOSED' };
    }

    tradeRepo.remove(orderId);
    return { status: 'CANCELLED' };
  }

  /**
   * Get the status of a paper order.
   * @param {string} orderId
   * @returns {Promise<{ orderId: string, status: string, filledQty: number, avgPrice: number }>}
   */
  async getOrderStatus(orderId) {
    const trade = tradeRepo.findById(orderId);
    return {
      orderId: trade.id,
      status: trade.status,
      filledQty: trade.lots * trade.lotSize,
      avgPrice: trade.entry,
    };
  }

  /**
   * Get all open positions for the user.
   * @returns {Promise<Array<{ instrument: string, qty: number, avgPrice: number, pnl: number }>>}
   */
  async getPositions() {
    const { items } = tradeRepo.findByUser(this.userId, { status: 'OPEN', pageSize: 1000 });
    return items.map((trade) => ({
      instrument: trade.instrument,
      qty: trade.lots * trade.lotSize,
      avgPrice: trade.entry,
      pnl: trade.grossPnl ?? 0,
    }));
  }

  /**
   * Get all holdings (closed winning trades) for the user.
   * For paper trading, holdings represent closed trades.
   * @returns {Promise<Array<{ instrument: string, qty: number, avgPrice: number }>>}
   */
  async getHoldings() {
    const { items } = tradeRepo.findByUser(this.userId, { pageSize: 1000 });
    return items
      .filter((trade) => trade.status !== 'OPEN')
      .map((trade) => ({
        instrument: trade.instrument,
        qty: trade.lots * trade.lotSize,
        avgPrice: trade.entry,
      }));
  }
}

export { PaperBrokerAdapter };
export default PaperBrokerAdapter;
