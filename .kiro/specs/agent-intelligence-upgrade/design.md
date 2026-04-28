# Design Document: Agent Intelligence Upgrade

## Overview

This design upgrades AlphaDesk's 13-agent system from blind LLM agents with synthetic indicators into a data-driven, self-improving trading intelligence engine. The upgrade introduces five new server-side modules that integrate into the existing analysis pipeline without replacing any current functionality.

The core problem: LLM agents currently receive only the user's text prompt and optional web search results. They hallucinate all market data. Algo agents derive EMAs and RSI from a single price point. No agent knows its own track record. This design fixes all of that.

### Key Design Decisions

1. **Data Injection as middleware, not prompt rewrite**: Rather than modifying each agent's system prompt to include data, a `DataInjectionService` assembles structured data blocks and prepends them to the user message. This keeps system prompts focused on behavior and data blocks focused on facts.

2. **Price series in SQLite, not external API**: Historical OHLCV candles are collected from the existing MarketDataService and stored in SQLite. This avoids new external dependencies and works offline with cached data.

3. **Performance tracking is event-driven**: When a signal resolves (WIN/LOSS), the `AgentPerformanceTracker` retroactively scores each agent that contributed. No polling, no batch jobs — just event hooks on signal status changes.

4. **Reward function is deterministic**: The scoring formula uses four weighted components with no randomness. This makes it testable and reproducible.

5. **Sandbox is pre-computed, not interactive**: Rather than giving LLMs a REPL, the sandbox pre-computes analytics (regime classification, pattern matching, backtest summaries) and injects the results as text. This is faster, safer, and works with any LLM provider.

## Architecture

### Enhanced Analysis Pipeline

```
User Prompt
    │
    ├──→ Web Data Package (always, cached 5min)
    │      └── News headlines, global markets, FII/DII provisional
    │
    ├──→ Market Data Block (always)
    │      └── Live indices, options chain summary, FII/DII flows, VIX
    │
    ├──→ Agent-Specific Data Package (per agent)
    │      └── StructBot: candles + EMAs + S/R levels
    │      └── QuantBot: full options chain + max pain + IV surface
    │      └── MacroBot: global markets + USD/INR + SGX Nifty
    │      └── ContrarianBot: OI positioning + sentiment + crowd data
    │      └── SynthBot: all agent biases + performance history
    │
    ├──→ Sandbox Context (per agent)
    │      └── Market regime, pattern match, backtest summary, volatility analysis
    │
    ├──→ Performance Feedback (per agent)
    │      └── Last 10 signal outcomes, accuracy %, warnings/praise
    │
    ▼
LLM Agents (5) ← system prompt + [data block + agent package + sandbox + feedback + user prompt]
    │
Algo Agents (6) ← real indicators from Technical_Indicator_Engine
    │
Master Agent ← all 11 outputs + performance weights
    │
Risk Engine ← signal + risk params + context
    │
Signal saved → AgentPerformanceTracker records each agent's contribution
```

### New Server Directory Structure (additions only)

```
server/
├── db/
│   ├── migrations/
│   │   └── 002_agent_intelligence.sql    # New tables
│   └── repositories/
│       ├── agentPerformanceRepo.js       # Agent outcome records
│       ├── agentMetricsRepo.js           # Aggregate metrics
│       ├── challengeRoundRepo.js         # Daily challenge results
│       └── priceSeriesRepo.js            # OHLCV candle storage
├── routes/
│   └── agents.js                         # /api/agents/* endpoints
└── services/
    ├── dataInjection.js                  # Assembles data blocks for LLM prompts
    ├── priceSeriesStore.js               # Collects and stores OHLCV candles
    ├── technicalIndicators.js            # EMA, RSI, MACD, Bollinger from price series
    ├── agentPerformanceTracker.js        # Records outcomes, computes rewards
    ├── agentSandbox.js                   # Pre-computes analytics for agent context
    └── challengeRunner.js                # Daily challenge round execution
```

## Components and Interfaces

### 1. DataInjectionService (`server/services/dataInjection.js`)

Assembles the complete data context for each LLM agent prompt. Called by the analyze route before each LLM agent invocation.

```javascript
class DataInjectionService {
  constructor({ marketDataService, webSearchService, technicalIndicators,
                priceSeriesStore, agentPerformanceTracker, agentSandbox,
                signalRepo, tradeRepo }) {}

  /**
   * Build the complete augmented prompt for an LLM agent.
   * @param {string} agentId - e.g. 'claude', 'gpt4o'
   * @param {string} userPrompt - The user's original prompt
   * @param {Object} context - { marketData, optionsChain, fiiDii, webData }
   * @returns {Promise<string>} The augmented prompt with all data blocks
   */
  async buildAugmentedPrompt(agentId, userPrompt, context) {}

  /** Build the common market data block (all agents get this). */
  _buildMarketDataBlock(marketData, optionsChain, fiiDii) {}

  /** Build agent-specific data package. */
  _buildAgentDataPackage(agentId, context) {}

  /** Build sandbox context with pre-computed analytics. */
  async _buildSandboxContext(agentId) {}

  /** Build performance feedback section. */
  _buildPerformanceFeedback(agentId) {}

  /** Build web data package (always included). */
  _buildWebDataPackage(webData) {}
}
```

### 2. PriceSeriesStore (`server/services/priceSeriesStore.js`)

Collects 1-minute OHLCV candles during market hours, aggregates to higher timeframes, persists to DB.

```javascript
class PriceSeriesStore {
  constructor({ marketDataService, db, scheduler }) {}

  /** Start collecting candles (called by scheduler during market hours). */
  async collectTick() {}

  /** Get candles for a symbol and interval. */
  getCandles(symbol, interval, count) {}

  /** Aggregate 1m candles to higher timeframes. */
  _aggregate(candles1m, targetIntervalMinutes) {}

  /** Persist in-memory candles to DB. */
  _persistToDb() {}

  /** Load candles from DB on startup. */
  _loadFromDb() {}

  /** Prune old candles beyond retention limits. */
  _pruneOldData() {}
}
```

### 3. TechnicalIndicatorEngine (`server/services/technicalIndicators.js`)

Computes real indicators from price series data. Pure functions, no state.

```javascript
/**
 * Compute EMA from close prices.
 * @param {number[]} closes - Array of close prices (oldest first)
 * @param {number} period - EMA period (e.g. 9, 21, 50)
 * @returns {number|null} Current EMA value, or null if insufficient data
 */
export function computeEMA(closes, period) {}

/**
 * Compute RSI using Wilder smoothing.
 * @param {number[]} closes
 * @param {number} period - Default 14
 * @returns {number|null} RSI value 0-100, or null if insufficient data
 */
export function computeRSI(closes, period = 14) {}

/**
 * Compute MACD (12, 26, 9).
 * @param {number[]} closes
 * @returns {{ macd: number, signal: number, histogram: number }|null}
 */
export function computeMACD(closes) {}

/**
 * Compute Bollinger Bands (20, 2).
 * @param {number[]} closes
 * @returns {{ upper: number, middle: number, lower: number }|null}
 */
export function computeBollingerBands(closes) {}

/**
 * Compute all indicators for a symbol.
 * @param {number[]} closes - 15-minute close prices
 * @returns {Object} All indicator values
 */
export function computeAllIndicators(closes) {}
```

### 4. AgentPerformanceTracker (`server/services/agentPerformanceTracker.js`)

Records agent contributions to signals and computes reward scores.

```javascript
class AgentPerformanceTracker {
  constructor({ agentPerformanceRepo, agentMetricsRepo, signalRepo }) {}

  /**
   * Record each agent's contribution when a signal is created.
   * Called after the analysis pipeline completes.
   */
  recordContributions(signalId, agentBiases, signalDirection) {}

  /**
   * Update outcomes when a signal resolves to WIN/LOSS.
   * Called when signal status changes.
   */
  resolveSignal(signalId, outcome, pnl) {}

  /**
   * Compute reward score for an agent.
   * score = 0.4×accuracy + 0.3×pnl_norm + 0.2×calibration + 0.1×consensus
   */
  computeRewardScore(agentId, timeWindow) {}

  /**
   * Get performance weight for master synthesis.
   * Range: 0.5 (worst) to 2.0 (best), default 1.0.
   */
  getPerformanceWeight(agentId) {}

  /** Get leaderboard data for all agents. */
  getLeaderboard() {}

  /** Recompute all agent metrics (called after signal resolution). */
  _recomputeMetrics(agentId) {}
}
```

### 5. AgentSandbox (`server/services/agentSandbox.js`)

Pre-computes analytics for injection into LLM prompts.

```javascript
class AgentSandbox {
  constructor({ priceSeriesStore, technicalIndicators, signalRepo, tradeRepo }) {}

  /**
   * Compute sandbox context for an agent.
   * @returns {{ regime: string, patternMatch: Object, backtestSummary: Object, volatilityAnalysis: Object }}
   */
  async computeContext(agentId) {}

  /** Classify current market regime from price action + VIX. */
  _classifyRegime(candles, vix) {}

  /** Find similar historical patterns. */
  _findPatternMatch(currentConditions) {}

  /** Summarize agent's recent backtest performance. */
  _backtestSummary(agentId) {}

  /** Compute volatility analysis. */
  _volatilityAnalysis(optionsChain, candles) {}
}
```

## Data Models

### New Database Tables (002_agent_intelligence.sql)

```sql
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
```

### Reward Function Formula

```
reward_score = (0.4 × direction_accuracy) + (0.3 × pnl_contribution_normalized) + (0.2 × confidence_calibration) + (0.1 × consensus_alignment)

Where:
- direction_accuracy = correct_calls / total_signals (0.0 to 1.0)
- pnl_contribution_normalized = agent_pnl / max(all_agent_pnls) (0.0 to 1.0)
- confidence_calibration = 1.0 - |predicted_win_rate - actual_win_rate| (0.0 to 1.0)
  where predicted_win_rate = avg_confidence / 100
- consensus_alignment = times_agreed_with_winner / total_signals (0.0 to 1.0)

Performance weight = clamp(reward_score / avg_all_scores, 0.5, 2.0)
Default when insufficient data (<10 signals): reward_score = 0.5, weight = 1.0
```

## Updated Agent System Prompts

Each LLM agent's system prompt gets a mandatory data usage preamble:

```
CRITICAL RULES:
1. You MUST reference the exact numbers provided in the ═══ DATA BLOCK ═══ below.
2. Do NOT hallucinate or estimate any prices, levels, or values.
3. If a data point is marked [DATA UNAVAILABLE], state that explicitly.
4. Your analysis MUST cite at least 5 specific numeric values from the data block.
5. Check your PAST PERFORMANCE section — adjust confidence based on your track record.
```

Agent-specific prompt upgrades focus on forcing data usage:
- **StructBot**: "Use the EMA(9/21/50) values from the data block. Reference the exact candle highs/lows for support/resistance."
- **QuantBot**: "Use the PCR, max pain, and IV percentile from the data block. All statistical calculations must reference the provided options chain."
- **MacroBot**: "Use the exact S&P 500, DXY, crude, gold values from the web data package. Do not estimate global market levels."
- **ContrarianBot**: "Reference the OI change data and PE/CE writing levels from the data block for positioning analysis."
- **SynthBot**: "Use the exact bias and confidence values from each agent listed in the data block. Reference each agent's performance weight."

## Pipeline Changes

The analyze route (`server/routes/analyze.js`) changes:

1. **Before Phase 1 (LLM agents)**: Call `dataInjectionService.buildAugmentedPrompt(agentId, prompt, context)` for each agent instead of using `webContext + prompt`
2. **Phase 2 (Algo agents)**: Pass `technicalIndicators` computed from `priceSeriesStore` candles instead of raw market data
3. **Phase 3 (Master synthesis)**: Include performance weights in the master prompt
4. **After signal creation**: Call `agentPerformanceTracker.recordContributions()` to log each agent's bias

The analyze route factory function gains new dependencies: `dataInjectionService`, `agentPerformanceTracker`, `technicalIndicators`, `priceSeriesStore`.

## Correctness Properties

### Property 1: EMA computation correctness
For any array of N close prices where N ≥ period, the computed EMA SHALL equal the standard exponential moving average formula applied sequentially.

### Property 2: RSI range bounds
For any array of close prices, the computed RSI SHALL be between 0 and 100 inclusive, or null if insufficient data.

### Property 3: Reward score bounds
For any agent with sufficient data, the reward score SHALL be between 0.0 and 1.0 inclusive.

### Property 4: Performance weight bounds
For any agent, the performance weight SHALL be between 0.5 and 2.0 inclusive.

### Property 5: Data injection completeness
For any LLM agent invocation with available market data, the augmented prompt SHALL contain at least the market data block, web data package, and performance feedback sections.

### Property 6: Candle aggregation consistency
For any set of 1-minute candles aggregated to a higher timeframe, the aggregated candle's high SHALL equal the maximum of the component highs, and the low SHALL equal the minimum of the component lows.

### Property 7: Signal contribution recording
For every signal created by the analysis pipeline, the agent_performance table SHALL contain exactly one record per agent that participated in that analysis.

## Frontend Changes

### New Page: Model Performance Dashboard (`client/src/pages/AgentPerformancePage.jsx`)

- Leaderboard table: rank, agent name, type, win rate, signals, reward score, weight, rank change
- Per-agent detail view with charts (accuracy over time, P&L contribution, confidence calibration)
- Challenge round history
- System-wide performance summary
- Auto-refresh every 60s during market hours

### Sidebar Addition
- New nav item: "Agent Performance" with Trophy icon, between Backtest and Settings

### API Functions
- `getAgentPerformance()` → `/api/agents/performance`
- `getAgentLeaderboard()` → `/api/agents/leaderboard`
- `getAgentDetail(agentId)` → `/api/agents/:id/detail`
