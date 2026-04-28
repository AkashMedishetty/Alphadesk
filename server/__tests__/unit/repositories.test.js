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

// Lazy-import repos after DB is initialized
let userRepo, settingsRepo, sessionRepo, signalRepo, tradeRepo, notificationRepo, backtestRepo;

describe('Repository modules', () => {
  let tmpDir;
  let db;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'alphadesk-repo-test-'));
    _resetForTesting();
    db = initializeDb(join(tmpDir, 'test.db'));

    // Dynamic imports so getDb() works after initializeDb
    userRepo = await import('../../db/repositories/userRepo.js');
    settingsRepo = await import('../../db/repositories/settingsRepo.js');
    sessionRepo = await import('../../db/repositories/sessionRepo.js');
    signalRepo = await import('../../db/repositories/signalRepo.js');
    tradeRepo = await import('../../db/repositories/tradeRepo.js');
    notificationRepo = await import('../../db/repositories/notificationRepo.js');
    backtestRepo = await import('../../db/repositories/backtestRepo.js');
  });

  afterEach(() => {
    _resetForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Helper: create a test user and return it */
  function createTestUser(suffix = '') {
    return userRepo.create({
      username: `testuser${suffix}`,
      email: `test${suffix}@example.com`,
      passwordHash: '$2b$10$fakehashvalue',
    });
  }

  /** Helper: create a test signal for a user */
  function createTestSignal(userId, overrides = {}) {
    return signalRepo.create({
      userId,
      direction: 'BULL',
      instrument: 'NIFTY 23100 CE',
      action: 'BUY',
      entry: 100,
      target: 150,
      stopLoss: 80,
      confidence: 75,
      consensus: 8,
      riskVerdict: 'APPROVED',
      ...overrides,
    });
  }

  // ─── userRepo ───────────────────────────────────────────────────────

  describe('userRepo', () => {
    it('creates a user and returns it with all fields', () => {
      const user = createTestUser();
      expect(user.id).toBeTypeOf('number');
      expect(user.username).toBe('testuser');
      expect(user.email).toBe('test@example.com');
      expect(user.passwordHash).toBe('$2b$10$fakehashvalue');
      expect(user.createdAt).toBeTruthy();
      expect(user.updatedAt).toBeTruthy();
    });

    it('findById returns the correct user', () => {
      const created = createTestUser();
      const found = userRepo.findById(created.id);
      expect(found.username).toBe('testuser');
    });

    it('findById throws NotFoundError for missing user', () => {
      expect(() => userRepo.findById(9999)).toThrow('not found');
    });

    it('findByUsername returns user or null', () => {
      createTestUser();
      expect(userRepo.findByUsername('testuser')).not.toBeNull();
      expect(userRepo.findByUsername('nonexistent')).toBeNull();
    });

    it('findByEmail returns user or null', () => {
      createTestUser();
      expect(userRepo.findByEmail('test@example.com')).not.toBeNull();
      expect(userRepo.findByEmail('nope@example.com')).toBeNull();
    });

    it('update modifies user fields', () => {
      const user = createTestUser();
      const updated = userRepo.update(user.id, { username: 'newname' });
      expect(updated.username).toBe('newname');
    });

    it('update throws NotFoundError for missing user', () => {
      expect(() => userRepo.update(9999, { username: 'x' })).toThrow('not found');
    });

    it('remove deletes a user', () => {
      const user = createTestUser();
      expect(userRepo.remove(user.id)).toBe(true);
      expect(() => userRepo.findById(user.id)).toThrow('not found');
    });

    it('remove throws NotFoundError for missing user', () => {
      expect(() => userRepo.remove(9999)).toThrow('not found');
    });

    it('rejects duplicate username', () => {
      createTestUser();
      expect(() => createTestUser()).toThrow();
    });
  });

  // ─── settingsRepo ──────────────────────────────────────────────────

  describe('settingsRepo', () => {
    it('set creates a new setting and get retrieves it', () => {
      const user = createTestUser();
      const setting = settingsRepo.set(user.id, 'theme', { mode: 'dark' });
      expect(setting.key).toBe('theme');
      expect(setting.value).toEqual({ mode: 'dark' });

      const retrieved = settingsRepo.get(user.id, 'theme');
      expect(retrieved.value).toEqual({ mode: 'dark' });
    });

    it('set upserts an existing setting', () => {
      const user = createTestUser();
      settingsRepo.set(user.id, 'theme', 'dark');
      const updated = settingsRepo.set(user.id, 'theme', 'light');
      expect(updated.value).toBe('light');
    });

    it('get throws NotFoundError for missing setting', () => {
      const user = createTestUser();
      expect(() => settingsRepo.get(user.id, 'nonexistent')).toThrow('not found');
    });

    it('getAllForUser returns all settings for a user', () => {
      const user = createTestUser();
      settingsRepo.set(user.id, 'a', 1);
      settingsRepo.set(user.id, 'b', 2);
      const all = settingsRepo.getAllForUser(user.id);
      expect(all).toHaveLength(2);
    });

    it('stores and retrieves complex JSON values', () => {
      const user = createTestUser();
      const complex = { providers: [{ name: 'ollama', models: ['llama3'] }], nested: { deep: true } };
      settingsRepo.set(user.id, 'config', complex);
      const retrieved = settingsRepo.get(user.id, 'config');
      expect(retrieved.value).toEqual(complex);
    });

    it('remove deletes a setting', () => {
      const user = createTestUser();
      settingsRepo.set(user.id, 'key1', 'val');
      expect(settingsRepo.remove(user.id, 'key1')).toBe(true);
      expect(() => settingsRepo.get(user.id, 'key1')).toThrow('not found');
    });

    it('remove throws NotFoundError for missing setting', () => {
      const user = createTestUser();
      expect(() => settingsRepo.remove(user.id, 'nope')).toThrow('not found');
    });
  });

  // ─── sessionRepo ──────────────────────────────────────────────────

  describe('sessionRepo', () => {
    it('creates a session and returns it', () => {
      const user = createTestUser();
      const session = sessionRepo.create({
        userId: user.id,
        prompt: 'Analyze NIFTY',
        title: 'NIFTY Analysis',
      });
      expect(session.id).toBeTypeOf('number');
      expect(session.prompt).toBe('Analyze NIFTY');
      expect(session.status).toBe('running');
      expect(session.agentResponses).toBeNull();
    });

    it('findById returns session with parsed JSON fields', () => {
      const user = createTestUser();
      const session = sessionRepo.create({
        userId: user.id,
        prompt: 'Test',
        title: 'Test Session',
      });
      const agentData = { bot1: { bias: 'BULL' } };
      sessionRepo.update(session.id, {
        agentResponses: agentData,
        masterSignal: { direction: 'BULL' },
        riskVerdict: { verdict: 'APPROVED' },
      });
      const found = sessionRepo.findById(session.id);
      expect(found.agentResponses).toEqual(agentData);
      expect(found.masterSignal).toEqual({ direction: 'BULL' });
      expect(found.riskVerdict).toEqual({ verdict: 'APPROVED' });
    });

    it('findById throws NotFoundError for missing session', () => {
      expect(() => sessionRepo.findById(9999)).toThrow('not found');
    });

    it('findByUser returns paginated results', () => {
      const user = createTestUser();
      for (let i = 0; i < 5; i++) {
        sessionRepo.create({ userId: user.id, prompt: `Prompt ${i}`, title: `Session ${i}` });
      }
      const page1 = sessionRepo.findByUser(user.id, { page: 1, pageSize: 2 });
      expect(page1.items).toHaveLength(2);
      expect(page1.total).toBe(5);
      expect(page1.page).toBe(1);
      expect(page1.pageSize).toBe(2);

      const page3 = sessionRepo.findByUser(user.id, { page: 3, pageSize: 2 });
      expect(page3.items).toHaveLength(1);
    });

    it('update modifies session fields', () => {
      const user = createTestUser();
      const session = sessionRepo.create({ userId: user.id, prompt: 'P', title: 'T' });
      const updated = sessionRepo.update(session.id, { status: 'completed', completedAt: '2024-01-01T00:00:00' });
      expect(updated.status).toBe('completed');
      expect(updated.completedAt).toBe('2024-01-01T00:00:00');
    });

    it('remove deletes a session', () => {
      const user = createTestUser();
      const session = sessionRepo.create({ userId: user.id, prompt: 'P', title: 'T' });
      expect(sessionRepo.remove(session.id)).toBe(true);
      expect(() => sessionRepo.findById(session.id)).toThrow('not found');
    });
  });

  // ─── signalRepo ───────────────────────────────────────────────────

  describe('signalRepo', () => {
    it('generates sequential IDs (SIG-001, SIG-002, ...)', () => {
      const user = createTestUser();
      const s1 = createTestSignal(user.id);
      const s2 = createTestSignal(user.id);
      const s3 = createTestSignal(user.id);
      expect(s1.id).toBe('SIG-001');
      expect(s2.id).toBe('SIG-002');
      expect(s3.id).toBe('SIG-003');
    });

    it('creates a signal with all fields', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id, {
        explainability: { technical: 40, quantitative: 35, macro: 25 },
        reasoning: 'Strong momentum',
        dissent: 'VIX elevated',
      });
      expect(signal.direction).toBe('BULL');
      expect(signal.instrument).toBe('NIFTY 23100 CE');
      expect(signal.explainability).toEqual({ technical: 40, quantitative: 35, macro: 25 });
      expect(signal.reasoning).toBe('Strong momentum');
    });

    it('findById returns the correct signal', () => {
      const user = createTestUser();
      const created = createTestSignal(user.id);
      const found = signalRepo.findById(created.id);
      expect(found.id).toBe(created.id);
    });

    it('findById throws NotFoundError for missing signal', () => {
      expect(() => signalRepo.findById('SIG-999')).toThrow('not found');
    });

    it('findByUser returns paginated results', () => {
      const user = createTestUser();
      for (let i = 0; i < 5; i++) {
        createTestSignal(user.id);
      }
      const result = signalRepo.findByUser(user.id, { page: 1, pageSize: 3 });
      expect(result.items).toHaveLength(3);
      expect(result.total).toBe(5);
    });

    it('findByUser filters by status', () => {
      const user = createTestUser();
      createTestSignal(user.id, { status: 'ACTIVE' });
      createTestSignal(user.id, { status: 'WIN' });
      createTestSignal(user.id, { status: 'ACTIVE' });

      const active = signalRepo.findByUser(user.id, { status: 'ACTIVE' });
      expect(active.total).toBe(2);

      const wins = signalRepo.findByUser(user.id, { status: 'WIN' });
      expect(wins.total).toBe(1);
    });

    it('update modifies signal fields', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);
      const updated = signalRepo.update(signal.id, { status: 'WIN', pnl: 500 });
      expect(updated.status).toBe('WIN');
      expect(updated.pnl).toBe(500);
    });

    it('remove deletes a signal', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);
      expect(signalRepo.remove(signal.id)).toBe(true);
      expect(() => signalRepo.findById(signal.id)).toThrow('not found');
    });
  });

  // ─── tradeRepo ────────────────────────────────────────────────────

  describe('tradeRepo', () => {
    it('generates sequential IDs (TRD-001, TRD-002, ...)', () => {
      const user = createTestUser();
      const t1 = tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      const t2 = tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      expect(t1.id).toBe('TRD-001');
      expect(t2.id).toBe('TRD-002');
    });

    it('creates a trade with all fields', () => {
      const user = createTestUser();
      const trade = tradeRepo.create({
        userId: user.id,
        instrument: 'NIFTY 23100 CE',
        direction: 'BULL',
        action: 'BUY',
        lots: 2,
        lotSize: 50,
        entry: 100,
        target: 150,
        stopLoss: 80,
        broker: 'paper',
      });
      expect(trade.instrument).toBe('NIFTY 23100 CE');
      expect(trade.lots).toBe(2);
      expect(trade.lotSize).toBe(50);
      expect(trade.status).toBe('OPEN');
      expect(trade.broker).toBe('paper');
    });

    it('creates a trade linked to a signal (foreign key)', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);
      const trade = tradeRepo.create({
        userId: user.id,
        signalId: signal.id,
        instrument: 'NIFTY CE',
        direction: 'BULL',
        action: 'BUY',
        lots: 1,
        lotSize: 50,
        entry: 100,
      });
      expect(trade.signalId).toBe(signal.id);
    });

    it('rejects trade with invalid signal_id (foreign key constraint)', () => {
      const user = createTestUser();
      expect(() => tradeRepo.create({
        userId: user.id,
        signalId: 'SIG-NONEXISTENT',
        instrument: 'NIFTY CE',
        direction: 'BULL',
        action: 'BUY',
        lots: 1,
        lotSize: 50,
        entry: 100,
      })).toThrow();
    });

    it('findByUser returns paginated results', () => {
      const user = createTestUser();
      for (let i = 0; i < 5; i++) {
        tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      }
      const result = tradeRepo.findByUser(user.id, { page: 1, pageSize: 2 });
      expect(result.items).toHaveLength(2);
      expect(result.total).toBe(5);
    });

    it('findByUser filters by status', () => {
      const user = createTestUser();
      tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100, status: 'OPEN' });
      tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100, status: 'WIN' });

      const open = tradeRepo.findByUser(user.id, { status: 'OPEN' });
      expect(open.total).toBe(1);
    });

    it('findBySignal returns trades for a signal', () => {
      const user = createTestUser();
      const signal = createTestSignal(user.id);
      tradeRepo.create({ userId: user.id, signalId: signal.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      tradeRepo.create({ userId: user.id, signalId: signal.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 2, lotSize: 50, entry: 110 });

      const trades = tradeRepo.findBySignal(signal.id);
      expect(trades).toHaveLength(2);
    });

    it('update modifies trade fields (close trade)', () => {
      const user = createTestUser();
      const trade = tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      const updated = tradeRepo.update(trade.id, {
        status: 'WIN',
        exitPrice: 150,
        grossPnl: 2500,
        brokerage: 20,
        stt: 5,
        netPnl: 2475,
        closedAt: '2024-01-01T15:30:00',
      });
      expect(updated.status).toBe('WIN');
      expect(updated.exitPrice).toBe(150);
      expect(updated.grossPnl).toBe(2500);
      expect(updated.netPnl).toBe(2475);
      expect(updated.closedAt).toBe('2024-01-01T15:30:00');
    });

    it('remove deletes a trade', () => {
      const user = createTestUser();
      const trade = tradeRepo.create({ userId: user.id, instrument: 'NIFTY CE', direction: 'BULL', action: 'BUY', lots: 1, lotSize: 50, entry: 100 });
      expect(tradeRepo.remove(trade.id)).toBe(true);
      expect(() => tradeRepo.findById(trade.id)).toThrow('not found');
    });
  });

  // ─── notificationRepo ─────────────────────────────────────────────

  describe('notificationRepo', () => {
    it('creates a notification and returns it', () => {
      const user = createTestUser();
      const notif = notificationRepo.create({
        userId: user.id,
        title: 'Signal Generated',
        body: 'NIFTY BULL signal at 23100',
        type: 'signal',
      });
      expect(notif.id).toBeTypeOf('number');
      expect(notif.title).toBe('Signal Generated');
      expect(notif.read).toBe(false);
    });

    it('findByUser returns recent notifications', () => {
      const user = createTestUser();
      for (let i = 0; i < 3; i++) {
        notificationRepo.create({ userId: user.id, title: `N${i}`, body: 'body', type: 'signal' });
      }
      const notifs = notificationRepo.findByUser(user.id);
      expect(notifs).toHaveLength(3);
    });

    it('findByUser respects limit', () => {
      const user = createTestUser();
      for (let i = 0; i < 5; i++) {
        notificationRepo.create({ userId: user.id, title: `N${i}`, body: 'body', type: 'signal' });
      }
      const notifs = notificationRepo.findByUser(user.id, 2);
      expect(notifs).toHaveLength(2);
    });

    it('unreadCount returns correct count', () => {
      const user = createTestUser();
      notificationRepo.create({ userId: user.id, title: 'N1', body: 'b', type: 'signal' });
      notificationRepo.create({ userId: user.id, title: 'N2', body: 'b', type: 'trade' });
      expect(notificationRepo.unreadCount(user.id)).toBe(2);
    });

    it('markRead marks a single notification as read', () => {
      const user = createTestUser();
      const notif = notificationRepo.create({ userId: user.id, title: 'N', body: 'b', type: 'signal' });
      const updated = notificationRepo.markRead(notif.id);
      expect(updated.read).toBe(true);
      expect(notificationRepo.unreadCount(user.id)).toBe(0);
    });

    it('markAllRead marks all notifications as read', () => {
      const user = createTestUser();
      notificationRepo.create({ userId: user.id, title: 'N1', body: 'b', type: 'signal' });
      notificationRepo.create({ userId: user.id, title: 'N2', body: 'b', type: 'trade' });
      const count = notificationRepo.markAllRead(user.id);
      expect(count).toBe(2);
      expect(notificationRepo.unreadCount(user.id)).toBe(0);
    });

    it('remove deletes a notification', () => {
      const user = createTestUser();
      const notif = notificationRepo.create({ userId: user.id, title: 'N', body: 'b', type: 'signal' });
      expect(notificationRepo.remove(notif.id)).toBe(true);
      expect(() => notificationRepo.findById(notif.id)).toThrow('not found');
    });
  });

  // ─── backtestRepo ─────────────────────────────────────────────────

  describe('backtestRepo', () => {
    it('creates a backtest and returns it', () => {
      const user = createTestUser();
      const bt = backtestRepo.create({
        userId: user.id,
        indexName: 'NIFTY',
        startDate: '2024-01-01',
        endDate: '2024-03-31',
        promptTemplate: 'Analyze {index}',
      });
      expect(bt.id).toBeTypeOf('number');
      expect(bt.indexName).toBe('NIFTY');
      expect(bt.startDate).toBe('2024-01-01');
      expect(bt.totalTrades).toBeNull();
    });

    it('creates a backtest with results', () => {
      const user = createTestUser();
      const results = { trades: [{ day: '2024-01-02', pnl: 100 }], equityCurve: [100, 200] };
      const bt = backtestRepo.create({
        userId: user.id,
        indexName: 'BANKNIFTY',
        startDate: '2024-01-01',
        endDate: '2024-01-31',
        promptTemplate: 'Test',
        totalTrades: 10,
        winRate: 0.6,
        totalPnl: 5000,
        maxDrawdown: -1000,
        sharpeRatio: 1.5,
        profitFactor: 2.0,
        results,
      });
      expect(bt.totalTrades).toBe(10);
      expect(bt.results).toEqual(results);
    });

    it('findById returns the correct backtest', () => {
      const user = createTestUser();
      const bt = backtestRepo.create({ userId: user.id, indexName: 'NIFTY', startDate: '2024-01-01', endDate: '2024-03-31', promptTemplate: 'T' });
      const found = backtestRepo.findById(bt.id);
      expect(found.indexName).toBe('NIFTY');
    });

    it('findById throws NotFoundError for missing backtest', () => {
      expect(() => backtestRepo.findById(9999)).toThrow('not found');
    });

    it('findByUser returns all backtests for a user', () => {
      const user = createTestUser();
      backtestRepo.create({ userId: user.id, indexName: 'NIFTY', startDate: '2024-01-01', endDate: '2024-03-31', promptTemplate: 'T1' });
      backtestRepo.create({ userId: user.id, indexName: 'BANKNIFTY', startDate: '2024-01-01', endDate: '2024-03-31', promptTemplate: 'T2' });
      const all = backtestRepo.findByUser(user.id);
      expect(all).toHaveLength(2);
    });

    it('update modifies backtest fields', () => {
      const user = createTestUser();
      const bt = backtestRepo.create({ userId: user.id, indexName: 'NIFTY', startDate: '2024-01-01', endDate: '2024-03-31', promptTemplate: 'T' });
      const updated = backtestRepo.update(bt.id, {
        totalTrades: 20,
        winRate: 0.55,
        results: { summary: 'done' },
      });
      expect(updated.totalTrades).toBe(20);
      expect(updated.winRate).toBe(0.55);
      expect(updated.results).toEqual({ summary: 'done' });
    });

    it('remove deletes a backtest', () => {
      const user = createTestUser();
      const bt = backtestRepo.create({ userId: user.id, indexName: 'NIFTY', startDate: '2024-01-01', endDate: '2024-03-31', promptTemplate: 'T' });
      expect(backtestRepo.remove(bt.id)).toBe(true);
      expect(() => backtestRepo.findById(bt.id)).toThrow('not found');
    });
  });
});
