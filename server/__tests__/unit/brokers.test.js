import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { initializeDb, _resetForTesting } from '../../db/database.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Lazy-import modules after DB is initialized
let BrokerAdapter, PaperBrokerAdapter, ZerodhaBrokerAdapter, AngelOneBrokerAdapter;
let calculateCharges;
let userRepo, tradeRepo, signalRepo;

describe('Broker Adapters', () => {
  let tmpDir;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'alphadesk-broker-test-'));
    _resetForTesting();
    initializeDb(join(tmpDir, 'test.db'));

    // Dynamic imports so getDb() works after initializeDb
    const brokerAdapterMod = await import('../../services/brokers/brokerAdapter.js');
    const paperBrokerMod = await import('../../services/brokers/paperBroker.js');
    const zerodhaMod = await import('../../services/brokers/zerodhaBroker.js');
    const angelOneMod = await import('../../services/brokers/angelOneBroker.js');

    BrokerAdapter = brokerAdapterMod.BrokerAdapter;
    PaperBrokerAdapter = paperBrokerMod.PaperBrokerAdapter;
    calculateCharges = paperBrokerMod.calculateCharges;
    ZerodhaBrokerAdapter = zerodhaMod.ZerodhaBrokerAdapter;
    AngelOneBrokerAdapter = angelOneMod.AngelOneBrokerAdapter;

    userRepo = await import('../../db/repositories/userRepo.js');
    tradeRepo = await import('../../db/repositories/tradeRepo.js');
    signalRepo = await import('../../db/repositories/signalRepo.js');
  });

  afterEach(() => {
    _resetForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Helper: create a test user */
  function createTestUser() {
    return userRepo.create({
      username: 'brokertest',
      email: 'broker@test.com',
      passwordHash: '$2b$10$fakehashvalue',
    });
  }

  // ─── BrokerAdapter base class ─────────────────────────────────────

  describe('BrokerAdapter (base class)', () => {
    it('placeOrder throws "Not implemented"', async () => {
      const adapter = new BrokerAdapter();
      await expect(adapter.placeOrder({})).rejects.toThrow('Not implemented');
    });

    it('cancelOrder throws "Not implemented"', async () => {
      const adapter = new BrokerAdapter();
      await expect(adapter.cancelOrder('id')).rejects.toThrow('Not implemented');
    });

    it('getOrderStatus throws "Not implemented"', async () => {
      const adapter = new BrokerAdapter();
      await expect(adapter.getOrderStatus('id')).rejects.toThrow('Not implemented');
    });

    it('getPositions throws "Not implemented"', async () => {
      const adapter = new BrokerAdapter();
      await expect(adapter.getPositions()).rejects.toThrow('Not implemented');
    });

    it('getHoldings throws "Not implemented"', async () => {
      const adapter = new BrokerAdapter();
      await expect(adapter.getHoldings()).rejects.toThrow('Not implemented');
    });
  });

  // ─── calculateCharges ─────────────────────────────────────────────

  describe('calculateCharges', () => {
    it('calculates correct charges for a BUY order', () => {
      const charges = calculateCharges({ action: 'BUY', price: 100, qty: 50 });

      // turnover = 100 * 50 = 5000
      expect(charges.brokerage).toBe(20);
      // STT is 0 for BUY
      expect(charges.stt).toBe(0);
      // Transaction charges: 5000 * 0.00053 = 2.65
      expect(charges.transactionCharges).toBe(2.65);
      // GST: 18% of (20 + 2.65) = 4.077 → 4.08
      expect(charges.gst).toBe(4.08);
      // SEBI fee: (5000 / 10000000) * 10 = 0.005 → 0.01
      expect(charges.sebiFee).toBe(0.01);
      // Stamp duty: 5000 * 0.00003 = 0.15
      expect(charges.stampDuty).toBe(0.15);
      // Total should be close to sum of components (rounding may differ slightly)
      expect(charges.totalCharges).toBeGreaterThan(0);
      const sum = charges.brokerage + charges.stt + charges.transactionCharges +
        charges.gst + charges.sebiFee + charges.stampDuty;
      expect(Math.abs(charges.totalCharges - sum)).toBeLessThan(0.02);
    });

    it('calculates correct charges for a SELL order', () => {
      const charges = calculateCharges({ action: 'SELL', price: 200, qty: 100 });

      // turnover = 200 * 100 = 20000
      expect(charges.brokerage).toBe(20);
      // STT: 20000 * 0.000125 = 2.5
      expect(charges.stt).toBe(2.5);
      // Transaction charges: 20000 * 0.00053 = 10.6
      expect(charges.transactionCharges).toBe(10.6);
      // GST: 18% of (20 + 10.6) = 5.508 → 5.51
      expect(charges.gst).toBe(5.51);
      // SEBI fee: (20000 / 10000000) * 10 = 0.02
      expect(charges.sebiFee).toBe(0.02);
      // Stamp duty is 0 for SELL
      expect(charges.stampDuty).toBe(0);
    });

    it('all charge components are non-negative', () => {
      const charges = calculateCharges({ action: 'BUY', price: 50, qty: 10 });
      expect(charges.brokerage).toBeGreaterThanOrEqual(0);
      expect(charges.stt).toBeGreaterThanOrEqual(0);
      expect(charges.transactionCharges).toBeGreaterThanOrEqual(0);
      expect(charges.gst).toBeGreaterThanOrEqual(0);
      expect(charges.sebiFee).toBeGreaterThanOrEqual(0);
      expect(charges.stampDuty).toBeGreaterThanOrEqual(0);
      expect(charges.totalCharges).toBeGreaterThanOrEqual(0);
    });

    it('totalCharges equals sum of individual components', () => {
      const charges = calculateCharges({ action: 'SELL', price: 150, qty: 75 });
      const sum = charges.brokerage + charges.stt + charges.transactionCharges +
        charges.gst + charges.sebiFee + charges.stampDuty;
      // Allow for floating point rounding
      expect(Math.abs(charges.totalCharges - sum)).toBeLessThan(0.02);
    });
  });

  // ─── PaperBrokerAdapter ───────────────────────────────────────────

  describe('PaperBrokerAdapter', () => {
    it('extends BrokerAdapter', () => {
      const user = createTestUser();
      const adapter = new PaperBrokerAdapter(user.id);
      expect(adapter).toBeInstanceOf(BrokerAdapter);
    });

    describe('placeOrder', () => {
      it('creates a trade and returns orderId and status', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const result = await adapter.placeOrder({
          instrument: 'NIFTY 23100 CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 2,
          lotSize: 50,
          entry: 100,
          target: 150,
          stopLoss: 80,
        });

        expect(result.orderId).toMatch(/^TRD-\d{3}$/);
        expect(result.status).toBe('OPEN');
      });

      it('stores charges on the trade record', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const result = await adapter.placeOrder({
          instrument: 'NIFTY 23100 CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 200,
        });

        const trade = tradeRepo.findById(result.orderId);
        expect(trade.brokerage).toBe(20);
        expect(trade.stampDuty).toBeGreaterThan(0);
        expect(trade.broker).toBe('paper');
      });

      it('links trade to a signal when signalId is provided', async () => {
        const user = createTestUser();
        const signal = signalRepo.create({
          userId: user.id,
          direction: 'BULL',
          instrument: 'NIFTY 23100 CE',
          action: 'BUY',
          entry: 100,
          target: 150,
          stopLoss: 80,
          confidence: 75,
          consensus: 8,
          riskVerdict: 'APPROVED',
        });

        const adapter = new PaperBrokerAdapter(user.id);
        const result = await adapter.placeOrder({
          instrument: 'NIFTY 23100 CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
          signalId: signal.id,
        });

        const trade = tradeRepo.findById(result.orderId);
        expect(trade.signalId).toBe(signal.id);
      });
    });

    describe('cancelOrder', () => {
      it('cancels an open trade', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const { orderId } = await adapter.placeOrder({
          instrument: 'NIFTY CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
        });

        const result = await adapter.cancelOrder(orderId);
        expect(result.status).toBe('CANCELLED');
      });

      it('returns ALREADY_CLOSED for a closed trade', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const { orderId } = await adapter.placeOrder({
          instrument: 'NIFTY CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
        });

        // Close the trade manually
        tradeRepo.update(orderId, { status: 'WIN' });

        const result = await adapter.cancelOrder(orderId);
        expect(result.status).toBe('ALREADY_CLOSED');
      });

      it('throws for non-existent order', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);
        await expect(adapter.cancelOrder('TRD-999')).rejects.toThrow('not found');
      });
    });

    describe('getOrderStatus', () => {
      it('returns correct status for an open trade', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const { orderId } = await adapter.placeOrder({
          instrument: 'NIFTY CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 2,
          lotSize: 50,
          entry: 150,
        });

        const status = await adapter.getOrderStatus(orderId);
        expect(status.orderId).toBe(orderId);
        expect(status.status).toBe('OPEN');
        expect(status.filledQty).toBe(100); // 2 lots × 50
        expect(status.avgPrice).toBe(150);
      });

      it('throws for non-existent order', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);
        await expect(adapter.getOrderStatus('TRD-999')).rejects.toThrow('not found');
      });
    });

    describe('getPositions', () => {
      it('returns open trades as positions', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        await adapter.placeOrder({
          instrument: 'NIFTY 23100 CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
        });

        await adapter.placeOrder({
          instrument: 'BANKNIFTY 48000 PE',
          direction: 'BEAR',
          action: 'BUY',
          lots: 1,
          lotSize: 25,
          entry: 200,
        });

        const positions = await adapter.getPositions();
        expect(positions).toHaveLength(2);
        expect(positions[0]).toHaveProperty('instrument');
        expect(positions[0]).toHaveProperty('qty');
        expect(positions[0]).toHaveProperty('avgPrice');
        expect(positions[0]).toHaveProperty('pnl');
      });

      it('returns empty array when no open trades', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);
        const positions = await adapter.getPositions();
        expect(positions).toEqual([]);
      });
    });

    describe('getHoldings', () => {
      it('returns closed trades as holdings', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        const { orderId } = await adapter.placeOrder({
          instrument: 'NIFTY 23100 CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
        });

        // Close the trade
        tradeRepo.update(orderId, { status: 'WIN', exitPrice: 150, grossPnl: 2500 });

        const holdings = await adapter.getHoldings();
        expect(holdings).toHaveLength(1);
        expect(holdings[0].instrument).toBe('NIFTY 23100 CE');
        expect(holdings[0].qty).toBe(50);
        expect(holdings[0].avgPrice).toBe(100);
      });

      it('excludes open trades from holdings', async () => {
        const user = createTestUser();
        const adapter = new PaperBrokerAdapter(user.id);

        await adapter.placeOrder({
          instrument: 'NIFTY CE',
          direction: 'BULL',
          action: 'BUY',
          lots: 1,
          lotSize: 50,
          entry: 100,
        });

        const holdings = await adapter.getHoldings();
        expect(holdings).toHaveLength(0);
      });
    });
  });

  // ─── ZerodhaBrokerAdapter ─────────────────────────────────────────

  describe('ZerodhaBrokerAdapter', () => {
    it('extends BrokerAdapter', () => {
      const adapter = new ZerodhaBrokerAdapter();
      expect(adapter).toBeInstanceOf(BrokerAdapter);
    });

    it('placeOrder throws "Broker not configured"', async () => {
      const adapter = new ZerodhaBrokerAdapter();
      await expect(adapter.placeOrder({})).rejects.toThrow('Broker not configured');
    });

    it('cancelOrder throws "Broker not configured"', async () => {
      const adapter = new ZerodhaBrokerAdapter();
      await expect(adapter.cancelOrder('id')).rejects.toThrow('Broker not configured');
    });

    it('getOrderStatus throws "Broker not configured"', async () => {
      const adapter = new ZerodhaBrokerAdapter();
      await expect(adapter.getOrderStatus('id')).rejects.toThrow('Broker not configured');
    });

    it('getPositions throws "Broker not configured"', async () => {
      const adapter = new ZerodhaBrokerAdapter();
      await expect(adapter.getPositions()).rejects.toThrow('Broker not configured');
    });

    it('getHoldings throws "Broker not configured"', async () => {
      const adapter = new ZerodhaBrokerAdapter();
      await expect(adapter.getHoldings()).rejects.toThrow('Broker not configured');
    });
  });

  // ─── AngelOneBrokerAdapter ────────────────────────────────────────

  describe('AngelOneBrokerAdapter', () => {
    it('extends BrokerAdapter', () => {
      const adapter = new AngelOneBrokerAdapter();
      expect(adapter).toBeInstanceOf(BrokerAdapter);
    });

    it('placeOrder throws "Broker not configured"', async () => {
      const adapter = new AngelOneBrokerAdapter();
      await expect(adapter.placeOrder({})).rejects.toThrow('Broker not configured');
    });

    it('cancelOrder throws "Broker not configured"', async () => {
      const adapter = new AngelOneBrokerAdapter();
      await expect(adapter.cancelOrder('id')).rejects.toThrow('Broker not configured');
    });

    it('getOrderStatus throws "Broker not configured"', async () => {
      const adapter = new AngelOneBrokerAdapter();
      await expect(adapter.getOrderStatus('id')).rejects.toThrow('Broker not configured');
    });

    it('getPositions throws "Broker not configured"', async () => {
      const adapter = new AngelOneBrokerAdapter();
      await expect(adapter.getPositions()).rejects.toThrow('Broker not configured');
    });

    it('getHoldings throws "Broker not configured"', async () => {
      const adapter = new AngelOneBrokerAdapter();
      await expect(adapter.getHoldings()).rejects.toThrow('Broker not configured');
    });
  });
});
