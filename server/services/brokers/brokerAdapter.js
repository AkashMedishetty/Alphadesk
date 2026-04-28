// Base Broker Adapter interface — all broker implementations extend this class.
// Methods throw "Not implemented" by default; subclasses must override them.
// Validates: Requirements 12.1

/**
 * @typedef {Object} PlaceOrderResult
 * @property {string} orderId
 * @property {string} status
 */

/**
 * @typedef {Object} CancelOrderResult
 * @property {string} status
 */

/**
 * @typedef {Object} OrderStatus
 * @property {string} orderId
 * @property {string} status
 * @property {number} filledQty
 * @property {number} avgPrice
 */

/**
 * @typedef {Object} Position
 * @property {string} instrument
 * @property {number} qty
 * @property {number} avgPrice
 * @property {number} pnl
 */

/**
 * @typedef {Object} Holding
 * @property {string} instrument
 * @property {number} qty
 * @property {number} avgPrice
 */

class BrokerAdapter {
  /**
   * Place a new order.
   * @param {Object} order - Order details (instrument, direction, action, lots, lotSize, entry, target, stopLoss, etc.)
   * @returns {Promise<PlaceOrderResult>}
   */
  async placeOrder(order) {
    throw new Error('Not implemented');
  }

  /**
   * Cancel an existing order.
   * @param {string} orderId
   * @returns {Promise<CancelOrderResult>}
   */
  async cancelOrder(orderId) {
    throw new Error('Not implemented');
  }

  /**
   * Get the status of an order.
   * @param {string} orderId
   * @returns {Promise<OrderStatus>}
   */
  async getOrderStatus(orderId) {
    throw new Error('Not implemented');
  }

  /**
   * Get all open positions.
   * @returns {Promise<Array<Position>>}
   */
  async getPositions() {
    throw new Error('Not implemented');
  }

  /**
   * Get all holdings.
   * @returns {Promise<Array<Holding>>}
   */
  async getHoldings() {
    throw new Error('Not implemented');
  }
}

export { BrokerAdapter };
export default BrokerAdapter;
