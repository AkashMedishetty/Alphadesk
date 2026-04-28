// Zerodha broker adapter — placeholder returning "Broker not configured" errors.
// Validates: Requirements 12.3

import { BrokerAdapter } from './brokerAdapter.js';

class ZerodhaBrokerAdapter extends BrokerAdapter {
  async placeOrder(_order) {
    throw new Error('Broker not configured: Zerodha API credentials are required');
  }

  async cancelOrder(_orderId) {
    throw new Error('Broker not configured: Zerodha API credentials are required');
  }

  async getOrderStatus(_orderId) {
    throw new Error('Broker not configured: Zerodha API credentials are required');
  }

  async getPositions() {
    throw new Error('Broker not configured: Zerodha API credentials are required');
  }

  async getHoldings() {
    throw new Error('Broker not configured: Zerodha API credentials are required');
  }
}

export { ZerodhaBrokerAdapter };
export default ZerodhaBrokerAdapter;
