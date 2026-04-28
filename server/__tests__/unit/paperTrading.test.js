import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PaperTradingService, resolveIndex, parseInstrument } from '../../services/paperTrading.js';

// ── Mock logger ──────────────────────────────────────────────────────────────

vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeTrade(overrides = {}) {
  return {
    id: 'TRD-001',
    userId: 1,
    signalId: null,
    instrument: 'NIFTY 23100 CE',
    direction: 'BULL',
    action: 'BUY',
    lots: 1,
    lotSize: 75,
    entry: 200,
    target: 250,
    stopLoss: 180,
    exitPrice: null,
    grossPnl: null,
    brokerage: 20,
    stt: 0,
    transactionCharges: 7.95,
    gst: 5.03,
    sebiFee: 0.02,
    stampDuty: 0.45,
    netPnl: null,
    status: 'OPEN',
    broker: 'paper',
    createdAt: '2025-01-15T10:00:00.000Z',
    closedAt: null,
    ...overrides,
  };
}

function makeOptionsChain(strikes = []) {
  return {
    strikes,
    timestamp: '2025-01-15T10:05:00.000Z',
  };
}

function createMocks() {
  const marketDataService = {
    getOptionsChain: vi.fn().mockResolvedValue({
      data: makeOptionsChain([
        { strike: 23100, ceLTP: 260, peLTP: 40, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        { strike: 23200, ceLTP: 210, peLTP: 55, ceOI: 800, peOI: 1500, ceVolume: 400, peVolume: 500, ceIV: 14, peIV: 15 },
      ]),
    }),
  };

  const notificationService = {
    send: vi.fn().mockResolvedValue({ id: 1 }),
  };

  const tradeRepo = {
    findByUser: vi.fn().mockReturnValue({ items: [], total: 0, page: 1, pageSize: 1000 }),
    update: vi.fn((id, data) => ({ id, ...data })),
  };

  return { marketDataService, notificationService, tradeRepo };
}

// ── Unit tests for helper functions ──────────────────────────────────────────

describe('resolveIndex()', () => {
  it('resolves NIFTY instruments', () => {
    expect(resolveIndex('NIFTY 23100 CE')).toBe('NIFTY');
    expect(resolveIndex('NIFTY 22900 PE')).toBe('NIFTY');
  });

  it('resolves BANKNIFTY instruments', () => {
    expect(resolveIndex('BANKNIFTY 49000 CE')).toBe('BANKNIFTY');
    expect(resolveIndex('BANK NIFTY 49000 PE')).toBe('BANKNIFTY');
  });

  it('returns null for unknown instruments', () => {
    expect(resolveIndex('SENSEX 72000 CE')).toBeNull();
    expect(resolveIndex('')).toBeNull();
    expect(resolveIndex(null)).toBeNull();
  });
});

describe('parseInstrument()', () => {
  it('parses NIFTY CE option', () => {
    expect(parseInstrument('NIFTY 23100 CE')).toEqual({ strike: 23100, optionType: 'CE' });
  });

  it('parses BANKNIFTY PE option', () => {
    expect(parseInstrument('BANKNIFTY 49000 PE')).toEqual({ strike: 49000, optionType: 'PE' });
  });

  it('returns null for invalid instruments', () => {
    expect(parseInstrument('NIFTY 50')).toBeNull();
    expect(parseInstrument('')).toBeNull();
    expect(parseInstrument(null)).toBeNull();
  });
});

// ── PaperTradingService tests ────────────────────────────────────────────────

describe('PaperTradingService', () => {
  let service;
  let mocks;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks = createMocks();
    service = new PaperTradingService(mocks);
  });

  // ── checkAndCloseTrades ────────────────────────────────────────────────

  describe('checkAndCloseTrades()', () => {
    it('returns empty array when no open trades exist', async () => {
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [], total: 0, page: 1, pageSize: 1000 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toEqual([]);
      expect(mocks.marketDataService.getOptionsChain).not.toHaveBeenCalled();
    });

    it('auto-closes a BUY trade when current price >= target (WIN)', async () => {
      const trade = makeTrade({ target: 250, stopLoss: 180 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // ceLTP for strike 23100 is 260, which is >= target 250
      mocks.tradeRepo.update.mockReturnValue({ ...trade, exitPrice: 260, status: 'WIN', netPnl: 100 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({
        exitPrice: 260,
        status: 'WIN',
      }));
      expect(mocks.notificationService.send).toHaveBeenCalledWith(1, expect.objectContaining({
        type: 'trade',
      }));
    });

    it('auto-closes a BUY trade when current price <= stopLoss (LOSS)', async () => {
      const trade = makeTrade({ entry: 200, target: 250, stopLoss: 180 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // Override options chain so ceLTP is below stop-loss
      mocks.marketDataService.getOptionsChain.mockResolvedValue({
        data: makeOptionsChain([
          { strike: 23100, ceLTP: 170, peLTP: 90, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        ]),
      });
      mocks.tradeRepo.update.mockReturnValue({ ...trade, exitPrice: 170, status: 'LOSS', netPnl: -200 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({
        exitPrice: 170,
        status: 'LOSS',
      }));
    });

    it('auto-closes a SELL trade when current price <= target (WIN)', async () => {
      const trade = makeTrade({ action: 'SELL', entry: 250, target: 200, stopLoss: 280 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // ceLTP for strike 23100 is 260 — not below target 200, so use a lower price
      mocks.marketDataService.getOptionsChain.mockResolvedValue({
        data: makeOptionsChain([
          { strike: 23100, ceLTP: 190, peLTP: 90, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        ]),
      });
      mocks.tradeRepo.update.mockReturnValue({ ...trade, exitPrice: 190, status: 'WIN', netPnl: 300 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({
        exitPrice: 190,
        status: 'WIN',
      }));
    });

    it('auto-closes a SELL trade when current price >= stopLoss (LOSS)', async () => {
      const trade = makeTrade({ action: 'SELL', entry: 250, target: 200, stopLoss: 280 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // ceLTP for strike 23100 is 290 — above stop-loss 280
      mocks.marketDataService.getOptionsChain.mockResolvedValue({
        data: makeOptionsChain([
          { strike: 23100, ceLTP: 290, peLTP: 10, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        ]),
      });
      mocks.tradeRepo.update.mockReturnValue({ ...trade, exitPrice: 290, status: 'LOSS', netPnl: -500 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({
        exitPrice: 290,
        status: 'LOSS',
      }));
    });

    it('does not close trades when price is between target and stop-loss', async () => {
      const trade = makeTrade({ entry: 200, target: 250, stopLoss: 180 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // ceLTP = 220, between SL (180) and target (250)
      mocks.marketDataService.getOptionsChain.mockResolvedValue({
        data: makeOptionsChain([
          { strike: 23100, ceLTP: 220, peLTP: 50, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        ]),
      });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toEqual([]);
      expect(mocks.tradeRepo.update).not.toHaveBeenCalled();
    });

    it('skips trades with no target and no stop-loss', async () => {
      const trade = makeTrade({ target: null, stopLoss: null });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toEqual([]);
      expect(mocks.tradeRepo.update).not.toHaveBeenCalled();
    });

    it('skips trades whose instrument cannot be resolved to an index', async () => {
      const trade = makeTrade({ instrument: 'SENSEX 72000 CE' });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toEqual([]);
    });

    it('skips trades whose strike is not found in the options chain', async () => {
      const trade = makeTrade({ instrument: 'NIFTY 99999 CE' });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toEqual([]);
    });

    it('handles multiple trades, closing only those that hit target/SL', async () => {
      const trade1 = makeTrade({ id: 'TRD-001', target: 250, stopLoss: 180 }); // ceLTP=260 >= 250 → WIN
      const trade2 = makeTrade({ id: 'TRD-002', instrument: 'NIFTY 23200 CE', entry: 200, target: 250, stopLoss: 180 }); // ceLTP=210, no close
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade1, trade2], total: 2, page: 1, pageSize: 1000 });
      mocks.tradeRepo.update.mockReturnValue({ ...trade1, exitPrice: 260, status: 'WIN', netPnl: 100 });

      const result = await service.checkAndCloseTrades(1);

      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledTimes(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({ status: 'WIN' }));
    });

    it('fetches options chain for each unique index only once', async () => {
      const trade1 = makeTrade({ id: 'TRD-001', instrument: 'NIFTY 23100 CE' });
      const trade2 = makeTrade({ id: 'TRD-002', instrument: 'NIFTY 23200 CE' });
      const trade3 = makeTrade({ id: 'TRD-003', instrument: 'BANKNIFTY 49000 CE', target: 300, stopLoss: 100 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade1, trade2, trade3], total: 3, page: 1, pageSize: 1000 });

      // Return different chains for NIFTY and BANKNIFTY
      mocks.marketDataService.getOptionsChain.mockImplementation(async (index) => {
        if (index === 'BANKNIFTY') {
          return { data: makeOptionsChain([{ strike: 49000, ceLTP: 150, peLTP: 80, ceOI: 500, peOI: 600, ceVolume: 200, peVolume: 300, ceIV: 12, peIV: 13 }]) };
        }
        return { data: makeOptionsChain([
          { strike: 23100, ceLTP: 220, peLTP: 50, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
          { strike: 23200, ceLTP: 210, peLTP: 55, ceOI: 800, peOI: 1500, ceVolume: 400, peVolume: 500, ceIV: 14, peIV: 15 },
        ]) };
      });

      await service.checkAndCloseTrades(1);

      // Should call getOptionsChain exactly twice: once for NIFTY, once for BANKNIFTY
      expect(mocks.marketDataService.getOptionsChain).toHaveBeenCalledTimes(2);
    });

    it('continues processing other trades when one trade update fails', async () => {
      const trade1 = makeTrade({ id: 'TRD-001', target: 250, stopLoss: 180 }); // ceLTP=260 → WIN
      const trade2 = makeTrade({ id: 'TRD-002', instrument: 'NIFTY 23200 CE', target: 200, stopLoss: 180 }); // ceLTP=210 >= 200 → WIN
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade1, trade2], total: 2, page: 1, pageSize: 1000 });

      let callCount = 0;
      mocks.tradeRepo.update.mockImplementation((id, data) => {
        callCount++;
        if (callCount === 1) throw new Error('DB error');
        return { id, ...data };
      });

      const result = await service.checkAndCloseTrades(1);

      // First trade fails, second succeeds
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('TRD-002');
    });
  });

  // ── _evaluateClose ─────────────────────────────────────────────────────

  describe('_evaluateClose()', () => {
    it('returns WIN for BUY when price equals target exactly', () => {
      const trade = makeTrade({ action: 'BUY', target: 250, stopLoss: 180 });
      expect(service._evaluateClose(trade, 250)).toEqual({ status: 'WIN' });
    });

    it('returns LOSS for BUY when price equals stopLoss exactly', () => {
      const trade = makeTrade({ action: 'BUY', target: 250, stopLoss: 180 });
      expect(service._evaluateClose(trade, 180)).toEqual({ status: 'LOSS' });
    });

    it('returns WIN for SELL when price equals target exactly', () => {
      const trade = makeTrade({ action: 'SELL', target: 200, stopLoss: 280 });
      expect(service._evaluateClose(trade, 200)).toEqual({ status: 'WIN' });
    });

    it('returns LOSS for SELL when price equals stopLoss exactly', () => {
      const trade = makeTrade({ action: 'SELL', target: 200, stopLoss: 280 });
      expect(service._evaluateClose(trade, 280)).toEqual({ status: 'LOSS' });
    });

    it('returns null when price is between target and stop-loss for BUY', () => {
      const trade = makeTrade({ action: 'BUY', target: 250, stopLoss: 180 });
      expect(service._evaluateClose(trade, 220)).toBeNull();
    });

    it('returns null when price is between target and stop-loss for SELL', () => {
      const trade = makeTrade({ action: 'SELL', target: 200, stopLoss: 280 });
      expect(service._evaluateClose(trade, 240)).toBeNull();
    });

    it('checks only target when stopLoss is null', () => {
      const trade = makeTrade({ action: 'BUY', target: 250, stopLoss: null });
      expect(service._evaluateClose(trade, 260)).toEqual({ status: 'WIN' });
      expect(service._evaluateClose(trade, 220)).toBeNull();
    });

    it('checks only stopLoss when target is null', () => {
      const trade = makeTrade({ action: 'BUY', target: null, stopLoss: 180 });
      expect(service._evaluateClose(trade, 170)).toEqual({ status: 'LOSS' });
      expect(service._evaluateClose(trade, 220)).toBeNull();
    });
  });

  // ── _closeTrade ────────────────────────────────────────────────────────

  describe('_closeTrade()', () => {
    it('calculates correct gross P&L for a winning BUY trade', () => {
      const trade = makeTrade({ entry: 200, lots: 1, lotSize: 75, brokerage: 20, stt: 0, transactionCharges: 7.95, gst: 5.03, sebiFee: 0.02, stampDuty: 0.45 });
      mocks.tradeRepo.update.mockImplementation((id, data) => ({ id, ...data }));

      const result = service._closeTrade(trade, 260, 'WIN');

      // grossPnl = (260 - 200) * 75 = 4500
      expect(result.grossPnl).toBe(4500);
      expect(result.status).toBe('WIN');
      expect(result.exitPrice).toBe(260);
      // netPnl = grossPnl - entryCharges - exitCharges
      expect(typeof result.netPnl).toBe('number');
      expect(result.netPnl).toBeLessThan(4500); // charges reduce net P&L
    });

    it('calculates correct gross P&L for a losing BUY trade', () => {
      const trade = makeTrade({ entry: 200, lots: 1, lotSize: 75, brokerage: 20, stt: 0, transactionCharges: 7.95, gst: 5.03, sebiFee: 0.02, stampDuty: 0.45 });
      mocks.tradeRepo.update.mockImplementation((id, data) => ({ id, ...data }));

      const result = service._closeTrade(trade, 170, 'LOSS');

      // grossPnl = (170 - 200) * 75 = -2250
      expect(result.grossPnl).toBe(-2250);
      expect(result.status).toBe('LOSS');
    });

    it('calculates correct gross P&L for a winning SELL trade', () => {
      const trade = makeTrade({ action: 'SELL', entry: 250, lots: 2, lotSize: 75, brokerage: 20, stt: 0, transactionCharges: 7.95, gst: 5.03, sebiFee: 0.02, stampDuty: 0.45 });
      mocks.tradeRepo.update.mockImplementation((id, data) => ({ id, ...data }));

      const result = service._closeTrade(trade, 200, 'WIN');

      // grossPnl = (250 - 200) * 150 = 7500
      expect(result.grossPnl).toBe(7500);
      expect(result.status).toBe('WIN');
    });

    it('accumulates exit charges on top of entry charges', () => {
      const trade = makeTrade({ entry: 200, lots: 1, lotSize: 75, brokerage: 20, stt: 0, transactionCharges: 7.95, gst: 5.03, sebiFee: 0.02, stampDuty: 0.45 });
      mocks.tradeRepo.update.mockImplementation((id, data) => ({ id, ...data }));

      service._closeTrade(trade, 260, 'WIN');

      // Brokerage should be entry brokerage (20) + exit brokerage (20) = 40
      const updateCall = mocks.tradeRepo.update.mock.calls[0][1];
      expect(updateCall.brokerage).toBe(40);
    });

    it('sets closedAt timestamp', () => {
      const trade = makeTrade();
      mocks.tradeRepo.update.mockImplementation((id, data) => ({ id, ...data }));

      service._closeTrade(trade, 260, 'WIN');

      const updateCall = mocks.tradeRepo.update.mock.calls[0][1];
      expect(updateCall.closedAt).toBeDefined();
      expect(typeof updateCall.closedAt).toBe('string');
    });
  });

  // ── _sendCloseNotification ─────────────────────────────────────────────

  describe('_sendCloseNotification()', () => {
    it('sends a WIN notification with target hit emoji', async () => {
      const trade = { id: 'TRD-001', instrument: 'NIFTY 23100 CE', exitPrice: 260, netPnl: 4400 };

      await service._sendCloseNotification(1, trade, 'WIN');

      expect(mocks.notificationService.send).toHaveBeenCalledWith(1, {
        title: expect.stringContaining('Target hit'),
        body: expect.stringContaining('260'),
        type: 'trade',
      });
    });

    it('sends a LOSS notification with stop-loss hit emoji', async () => {
      const trade = { id: 'TRD-001', instrument: 'NIFTY 23100 CE', exitPrice: 170, netPnl: -2300 };

      await service._sendCloseNotification(1, trade, 'LOSS');

      expect(mocks.notificationService.send).toHaveBeenCalledWith(1, {
        title: expect.stringContaining('Stop-loss hit'),
        body: expect.stringContaining('170'),
        type: 'trade',
      });
    });

    it('does not throw when notification service fails', async () => {
      mocks.notificationService.send.mockRejectedValue(new Error('push failed'));
      const trade = { id: 'TRD-001', instrument: 'NIFTY 23100 CE', exitPrice: 260, netPnl: 100 };

      await expect(service._sendCloseNotification(1, trade, 'WIN')).resolves.not.toThrow();
    });
  });

  // ── PE option handling ─────────────────────────────────────────────────

  describe('PE option price lookup', () => {
    it('uses peLTP for PE instruments', async () => {
      const trade = makeTrade({ instrument: 'NIFTY 23100 PE', action: 'BUY', entry: 30, target: 50, stopLoss: 20 });
      mocks.tradeRepo.findByUser.mockReturnValue({ items: [trade], total: 1, page: 1, pageSize: 1000 });
      // peLTP for strike 23100 is 40, which is between SL (20) and target (50)
      mocks.marketDataService.getOptionsChain.mockResolvedValue({
        data: makeOptionsChain([
          { strike: 23100, ceLTP: 260, peLTP: 55, ceOI: 1000, peOI: 2000, ceVolume: 500, peVolume: 600, ceIV: 15, peIV: 16 },
        ]),
      });
      mocks.tradeRepo.update.mockReturnValue({ ...trade, exitPrice: 55, status: 'WIN', netPnl: 100 });

      const result = await service.checkAndCloseTrades(1);

      // peLTP=55 >= target=50 → WIN
      expect(result).toHaveLength(1);
      expect(mocks.tradeRepo.update).toHaveBeenCalledWith('TRD-001', expect.objectContaining({
        exitPrice: 55,
        status: 'WIN',
      }));
    });
  });
});
