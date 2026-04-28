// SQLite database connection, migration runner, and lifecycle management
// Validates: Requirements 7.1, 7.2, 7.7, 17.5

import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import logger from '../utils/logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DB_PATH = process.env.DB_PATH || join(__dirname, 'alphadesk.db');
const MIGRATIONS_DIR = join(__dirname, 'migrations');
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

/** @type {import('better-sqlite3').Database | null} */
let db = null;

/**
 * Attempt to open a better-sqlite3 connection with exponential backoff.
 * Retries up to MAX_RETRIES times with delays of 1s, 2s, 4s.
 * @param {string} dbPath
 * @returns {import('better-sqlite3').Database}
 */
function connectWithRetry(dbPath) {
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const connection = new Database(dbPath);
      logger.info({ message: 'Database connection established', path: dbPath });
      return connection;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt); // 1s, 2s, 4s
        logger.warn({
          message: `Database connection failed, retrying in ${delay}ms`,
          attempt: attempt + 1,
          maxRetries: MAX_RETRIES,
          error: err.message,
        });
        // Synchronous sleep — acceptable here because this only runs at startup
        sleepSync(delay);
      }
    }
  }

  logger.error({
    message: 'Database connection failed after all retries',
    maxRetries: MAX_RETRIES,
    error: lastError?.message,
  });
  throw lastError;
}

/**
 * Synchronous sleep using Atomics.wait on a SharedArrayBuffer.
 * @param {number} ms
 */
function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4);
  const view = new Int32Array(buf);
  Atomics.wait(view, 0, 0, ms);
}

/**
 * Run all pending SQL migration files from the migrations directory.
 * Tracks applied migrations in a _migrations meta-table.
 * Files are executed in alphabetical order (e.g. 001_initial.sql, 002_add_foo.sql).
 * @param {import('better-sqlite3').Database} connection
 */
function runMigrations(connection) {
  // Create migrations tracking table
  connection.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT UNIQUE NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set(
    connection.prepare('SELECT filename FROM _migrations').all().map((r) => r.filename),
  );

  // Read .sql files from migrations dir, sorted alphabetically
  let files;
  try {
    files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
  } catch {
    logger.warn({ message: 'No migrations directory found, skipping migrations' });
    return;
  }

  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    logger.debug({ message: 'No pending migrations' });
    return;
  }

  for (const file of pending) {
    const filePath = join(MIGRATIONS_DIR, file);
    const sql = readFileSync(filePath, 'utf-8');

    logger.info({ message: `Running migration: ${file}` });

    // Execute the entire migration inside a transaction
    connection.transaction(() => {
      connection.exec(sql);
      connection.prepare('INSERT INTO _migrations (filename) VALUES (?)').run(file);
    })();

    logger.info({ message: `Migration applied: ${file}` });
  }
}

/**
 * Initialize the database: connect, enable WAL + foreign keys, run migrations.
 * Call this once at server startup.
 * @param {string} [dbPath] - Override the default database path (useful for testing)
 * @returns {import('better-sqlite3').Database}
 */
export function initializeDb(dbPath) {
  if (db) return db;

  const resolvedPath = dbPath || DB_PATH;
  db = connectWithRetry(resolvedPath);

  // Enable WAL mode for better concurrent read performance
  db.pragma('journal_mode = WAL');

  // Enable foreign key constraint enforcement
  db.pragma('foreign_keys = ON');

  logger.info({
    message: 'Database pragmas set',
    journalMode: db.pragma('journal_mode', { simple: true }),
    foreignKeys: db.pragma('foreign_keys', { simple: true }),
  });

  // Run pending migrations
  runMigrations(db);

  return db;
}

/**
 * Get the current database connection.
 * Throws if initializeDb() has not been called.
 * @returns {import('better-sqlite3').Database}
 */
export function getDb() {
  if (!db) {
    throw new Error('Database not initialized. Call initializeDb() first.');
  }
  return db;
}

/**
 * Close the database connection gracefully.
 * Safe to call multiple times.
 */
export function closeDb() {
  if (db) {
    db.close();
    logger.info({ message: 'Database connection closed' });
    db = null;
  }
}

/**
 * Reset internal state. For testing only — allows re-initialization with a new path.
 */
export function _resetForTesting() {
  if (db) {
    try { db.close(); } catch { /* already closed */ }
  }
  db = null;
}

// Exported for testing purposes
export { connectWithRetry, runMigrations, sleepSync };
