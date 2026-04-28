// Angel One broker adapter — placeholder returning "Broker not configured" errors.
// Validates: Requirements 12.3

import { BrokerAdapter } from './brokerAdapter.js';

class AngelOneBrokerAdapter extends BrokerAdapter {
  async placeOrder(_order) {
    throw new Error('Broker not configured: Angel One API credentials are required');
  }

  async cancelOrder(_orderId) {
    throw new Error('Broker not configured: Angel One API credentials are required');
  }

  async getOrderStatus(_orderId) {
    throw new Error('Broker not configured: Angel One API credentials are required');
  }

  async getPositions() {
    throw new Error('Broker not configured: Angel One API credentials are required');
  }

  async getHoldings() {
    throw new Error('Broker not configured: Angel One API credentials are required');
  }
}

export { AngelOneBrokerAdapter };
export default AngelOneBrokerAdapter;
