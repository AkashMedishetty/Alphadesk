import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  initializeDb,
  getDb,
  closeDb,
  connectWithRetry,
  _resetForTesting,
} from '../../db/database.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('database module', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'alphadesk-db-test-'));
    // Reset singleton state before each test
    _resetForTesting();
  });

  afterEach(() => {
    // Ensure connection is closed and state is reset
    _resetForTesting();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('initializeDb()', () => {
    it('creates a new database file and returns a connection', () => {
      const dbPath = join(tmpDir, 'test.db');
      const db = initializeDb(dbPath);
      expect(db).toBeDefined();
      expect(typeof db.prepare).toBe('function');
    });

    it('enables WAL journal mode', () => {
      const dbPath = join(tmpDir, 'wal-test.db');
      const db = initializeDb(dbPath);
      const mode = db.pragma('journal_mode', { simple: true });
      expect(mode).toBe('wal');
    });

    it('enables foreign key constraints', () => {
      const dbPath = join(tmpDir, 'fk-test.db');
      const db = initializeDb(dbPath);
      const fk = db.pragma('foreign_keys', { simple: true });
      expect(fk).toBe(1);
    });

    it('runs migrations and creates all 9 tables', () => {
      const dbPath = join(tmpDir, 'migration-test.db');
      const db = initializeDb(dbPath);

      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name",
        )
        .all()
        .map((r) => r.name);

      expect(tables).toContain('users');
      expect(tables).toContain('settings');
      expect(tables).toContain('analysis_sessions');
      expect(tables).toContain('signals');
      expect(tables).toContain('trades');
      expect(tables).toContain('notifications');
      expect(tables).toContain('backtests');
      expect(tables).toContain('market_events');
      expect(tables).toContain('web_search_cache');
    });

    it('creates performance indexes', () => {
      const dbPath = join(tmpDir, 'index-test.db');
      const db = initializeDb(dbPath);

      const indexes = db
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'")
        .all()
        .map((r) => r.name);

      expect(indexes).toContain('idx_signals_user');
      expect(indexes).toContain('idx_signals_status');
      expect(indexes).toContain('idx_signals_created');
      expect(indexes).toContain('idx_trades_user');
      expect(indexes).toContain('idx_trades_status');
      expect(indexes).toContain('idx_trades_signal');
      expect(indexes).toContain('idx_sessions_user');
      expect(indexes).toContain('idx_notifications_user');
    });

    it('returns the same connection on repeated calls', () => {
      const dbPath = join(tmpDir, 'singleton-test.db');
      const db1 = initializeDb(dbPath);
      const db2 = initializeDb(dbPath);
      expect(db1).toBe(db2);
    });

    it('tracks applied migrations in _migrations table', () => {
      const dbPath = join(tmpDir, 'track-test.db');
      const db = initializeDb(dbPath);

      const migrations = db.prepare('SELECT filename FROM _migrations').all();
      expect(migrations.length).toBeGreaterThanOrEqual(1);
      expect(migrations[0].filename).toBe('001_initial.sql');
    });
  });

  describe('getDb()', () => {
    it('throws when database is not initialized', () => {
      expect(() => getDb()).toThrow('Database not initialized');
    });

    it('returns the connection after initialization', () => {
      const dbPath = join(tmpDir, 'getdb-test.db');
      initializeDb(dbPath);
      const db = getDb();
      expect(db).toBeDefined();
      expect(typeof db.prepare).toBe('function');
    });
  });

  describe('closeDb()', () => {
    it('closes the connection and resets state', () => {
      const dbPath = join(tmpDir, 'close-test.db');
      initializeDb(dbPath);
      closeDb();
      expect(() => getDb()).toThrow('Database not initialized');
    });

    it('is safe to call multiple times', () => {
      const dbPath = join(tmpDir, 'multi-close-test.db');
      initializeDb(dbPath);
      closeDb();
      closeDb(); // should not throw
    });
  });

  describe('migration runner', () => {
    it('does not re-run already applied migrations', () => {
      const dbPath = join(tmpDir, 'idempotent-test.db');
      const db = initializeDb(dbPath);

      const count1 = db.prepare('SELECT COUNT(*) as cnt FROM _migrations').get().cnt;
      closeDb();

      // Re-initialize with the same DB file — should not re-run migrations
      _resetForTesting();
      const db2 = initializeDb(dbPath);
      const count2 = db2.prepare('SELECT COUNT(*) as cnt FROM _migrations').get().cnt;
      expect(count2).toBe(count1);
    });
  });

  describe('foreign key enforcement', () => {
    it('rejects inserts with invalid foreign key references', () => {
      const dbPath = join(tmpDir, 'fk-enforce-test.db');
      const db = initializeDb(dbPath);

      // Attempt to insert a signal with a non-existent user_id
      expect(() => {
        db.prepare(
          `INSERT INTO signals (id, user_id, direction, instrument, action, entry, target, stop_loss, confidence, consensus, risk_verdict)
           VALUES ('SIG-001', 999, 'BULL', 'NIFTY CE', 'BUY', 100, 150, 80, 70, 8, 'APPROVED')`,
        ).run();
      }).toThrow(/FOREIGN KEY/);
    });
  });

  describe('connectWithRetry()', () => {
    it('connects successfully on first attempt for valid path', () => {
      const dbPath = join(tmpDir, 'retry-ok.db');
      const connection = connectWithRetry(dbPath);
      expect(connection).toBeDefined();
      expect(typeof connection.prepare).toBe('function');
      connection.close();
    });

    it('throws after exhausting retries for invalid path', { timeout: 15000 }, () => {
      // A path inside a non-existent deeply nested directory should fail
      const badPath = join(tmpDir, 'no', 'such', 'deep', 'dir', 'test.db');
      expect(() => connectWithRetry(badPath)).toThrow();
    });
  });
});
