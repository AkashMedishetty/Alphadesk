-- 001_initial.sql
-- Initial schema for AlphaDesk production platform
-- Creates all 9 core tables and performance indexes

-- Users table
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- User settings (JSON blob per user)
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, key)
);

-- Analysis sessions
CREATE TABLE IF NOT EXISTS analysis_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  prompt TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  agent_responses TEXT,
  master_signal TEXT,
  risk_verdict TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  completed_at TEXT
);

-- Signals
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  session_id INTEGER REFERENCES analysis_sessions(id),
  direction TEXT NOT NULL,
  instrument TEXT NOT NULL,
  action TEXT NOT NULL,
  entry REAL NOT NULL,
  target REAL NOT NULL,
  stop_loss REAL NOT NULL,
  confidence INTEGER NOT NULL,
  consensus INTEGER NOT NULL,
  total_agents INTEGER NOT NULL DEFAULT 11,
  reasoning TEXT,
  dissent TEXT,
  explainability TEXT,
  risk_verdict TEXT NOT NULL,
  risk_reason TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  pnl REAL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Trades
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  signal_id TEXT REFERENCES signals(id),
  instrument TEXT NOT NULL,
  direction TEXT NOT NULL,
  action TEXT NOT NULL,
  lots INTEGER NOT NULL,
  lot_size INTEGER NOT NULL,
  entry REAL NOT NULL,
  target REAL,
  stop_loss REAL,
  exit_price REAL,
  gross_pnl REAL,
  brokerage REAL DEFAULT 0,
  stt REAL DEFAULT 0,
  transaction_charges REAL DEFAULT 0,
  gst REAL DEFAULT 0,
  sebi_fee REAL DEFAULT 0,
  stamp_duty REAL DEFAULT 0,
  net_pnl REAL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  broker TEXT NOT NULL DEFAULT 'paper',
  created_at TEXT DEFAULT (datetime('now')),
  closed_at TEXT
);

-- Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  type TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Backtest results
CREATE TABLE IF NOT EXISTS backtests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  index_name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  prompt_template TEXT NOT NULL,
  total_trades INTEGER,
  win_rate REAL,
  total_pnl REAL,
  max_drawdown REAL,
  sharpe_ratio REAL,
  profit_factor REAL,
  results TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Market events calendar
CREATE TABLE IF NOT EXISTS market_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_date TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  vix_impact TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Web search cache
CREATE TABLE IF NOT EXISTS web_search_cache (
  query_hash TEXT PRIMARY KEY,
  results TEXT NOT NULL,
  cached_at TEXT DEFAULT (datetime('now'))
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_signals_user ON signals(user_id);
CREATE INDEX IF NOT EXISTS idx_signals_status ON signals(status);
CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at);
CREATE INDEX IF NOT EXISTS idx_trades_user ON trades(user_id);
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades(status);
CREATE INDEX IF NOT EXISTS idx_trades_signal ON trades(signal_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON analysis_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read);
