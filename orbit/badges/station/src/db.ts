/**
 * SQLite storage via the built-in `node:sqlite` (no native deps → runs in Termux, on a Pi, a Mac or an x86 box).
 * Schema follows badges/SPEC.md "Data model (station)"; extra columns are additive.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, SqlValue>;

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE IF NOT EXISTS attendees (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    first TEXT NOT NULL DEFAULT '',
    last TEXT NOT NULL DEFAULT '',
    company TEXT,
    title TEXT,
    category TEXT,
    email TEXT,
    phone TEXT,
    extra TEXT,
    checked_in_at TEXT,
    printed_count INTEGER NOT NULL DEFAULT 0,
    last_printed_at TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS attendees_updated ON attendees(updated_at);

  CREATE TABLE IF NOT EXISTS print_jobs (
    id TEXT PRIMARY KEY,
    attendee_id TEXT,
    template TEXT NOT NULL,
    state TEXT NOT NULL,
    printer TEXT,
    ipp_job_id TEXT,
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'badge',
    copies INTEGER NOT NULL DEFAULT 1,
    profile_id TEXT,
    slot INTEGER,
    request_id TEXT UNIQUE,
    message TEXT,
    meta TEXT,
    next_attempt_at TEXT,
    finished_at TEXT
  );
  CREATE INDEX IF NOT EXISTS print_jobs_state ON print_jobs(state, printer);
  CREATE INDEX IF NOT EXISTS print_jobs_created ON print_jobs(created_at);

  CREATE TABLE IF NOT EXISTS printers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    backend TEXT NOT NULL,
    queue TEXT,
    uri TEXT,
    device_id TEXT,
    formats TEXT,
    resolutions TEXT,
    driver_options TEXT,
    last_state TEXT,
    markers TEXT,
    status TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS media_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    printer_id TEXT,
    page_size TEXT NOT NULL DEFAULT 'A6',
    custom_w_mm REAL,
    custom_h_mm REAL,
    media_type TEXT,
    input_slot TEXT,
    darkness TEXT,
    resolution TEXT,
    driver_options TEXT,
    offset_x_mm REAL NOT NULL DEFAULT 0,
    offset_y_mm REAL NOT NULL DEFAULT 0,
    scale_pct REAL NOT NULL DEFAULT 100,
    printable_margin_mm REAL,
    bleed_safe_mm REAL,
    copies INTEGER NOT NULL DEFAULT 1,
    orientation TEXT NOT NULL DEFAULT 'portrait',
    collate_copies INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    name TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    last_seen_at TEXT
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS webhook_outbox (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT NOT NULL,
    last_error TEXT,
    delivered_at TEXT,
    dead_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS webhook_outbox_due ON webhook_outbox(delivered_at, dead_at, next_attempt_at);
  `,
];

export class Db {
  readonly sql: DatabaseSync;
  private cache = new Map<string, StatementSync>();

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.sql = new DatabaseSync(path);
    this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.migrate();
  }

  private migrate(): void {
    const v = Number((this.sql.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    for (let i = v; i < MIGRATIONS.length; i++) {
      this.tx(() => {
        this.sql.exec(MIGRATIONS[i]!);
        this.sql.exec(`PRAGMA user_version = ${i + 1}`);
      });
    }
  }

  stmt(sql: string): StatementSync {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.sql.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  get<T = Row>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: SqlValue[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SqlValue[]): { changes: number } {
    const r = this.stmt(sql).run(...params);
    return { changes: Number(r.changes) };
  }

  private depth = 0;
  /** Run `fn` in a transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.sql.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const r = fn();
      this.depth--;
      this.sql.exec('COMMIT');
      return r;
    } catch (e) {
      this.depth--;
      try {
        this.sql.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw e;
    }
  }

  close(): void {
    this.cache.clear();
    try {
      this.sql.close();
    } catch {
      /* already closed */
    }
  }
}
