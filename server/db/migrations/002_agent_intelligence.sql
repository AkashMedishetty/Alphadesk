-- 002_agent_intelligence.sql
-- Agent intelligence upgrade: performance tracking, metrics, challenge rounds, price series

-- Agent performance records (per-agent per-signal outcomes)
CREATE TABLE IF NOT EXISTS agent_performance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  signal_id TEXT NOT NULL REFERENCES signals(id),
  agent_bias TEXT NOT NULL,
  signal_direction TEXT NOT NULL,
  outcome TEXT,
  pnl_contribution REAL,
  confidence_at_signal INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Aggregate agent metrics (computed from agent_performance)
CREATE TABLE IF NOT EXISTS agent_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  time_window TEXT NOT NULL,
  win_rate REAL,
  total_signals INTEGER DEFAULT 0,
  correct_calls INTEGER DEFAULT 0,
  avg_win_confidence REAL,
  avg_loss_confidence REAL,
  pnl_contribution REAL DEFAULT 0,
  reward_score REAL DEFAULT 0.5,
  performance_weight REAL DEFAULT 1.0,
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(agent_id, time_window)
);

-- Daily challenge round results
CREATE TABLE IF NOT EXISTS challenge_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round_date TEXT NOT NULL UNIQUE,
  results TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- OHLCV price series candles
CREATE TABLE IF NOT EXISTS price_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL,
  interval TEXT NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume INTEGER DEFAULT 0,
  timestamp TEXT NOT NULL,
  UNIQUE(symbol, interval, timestamp)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_agent_perf_agent ON agent_performance(agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_perf_signal ON agent_performance(signal_id);
CREATE INDEX IF NOT EXISTS idx_agent_metrics_agent ON agent_metrics(agent_id, time_window);
CREATE INDEX IF NOT EXISTS idx_price_series_lookup ON price_series(symbol, interval, timestamp);
