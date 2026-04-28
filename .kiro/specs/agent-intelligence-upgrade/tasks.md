# Implementation Plan: Agent Intelligence Upgrade

## Overview

Upgrade AlphaDesk's 13-agent system with real data injection, proper technical indicators, agent performance tracking, competitive model system, and computation sandboxes. Implementation follows a bottom-up approach: database schema first, then core services, then pipeline integration, then frontend.

## Tasks

- [x] 1. Database schema extension and new repositories
  - [x] 1.1 Create migration 002_agent_intelligence.sql and new repositories
    - Create `server/db/migrations/002_agent_intelligence.sql` with 4 new tables: agent_performance, agent_metrics, challenge_rounds, price_series (with indexes)
    - Create `server/db/repositories/agentPerformanceRepo.js` — CRUD for agent_performance table (recordContribution, resolveOutcome, findByAgent, findBySignal)
    - Create `server/db/repositories/agentMetricsRepo.js` — CRUD for agent_metrics table (getMetrics, upsertMetrics, getLeaderboard)
    - Create `server/db/repositories/challengeRoundRepo.js` — CRUD for challenge_rounds table (create, findRecent, findByDate)
    - Create `server/db/repositories/priceSeriesRepo.js` — CRUD for price_series table (insertCandle, getCandles, pruneOld)
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

- [x] 2. Technical Indicator Engine
  - [x] 2.1 Implement proper technical indicator calculations
    - Create `server/services/technicalIndicators.js` with pure functions: computeEMA(closes, period), computeRSI(closes, period), computeMACD(closes), computeBollingerBands(closes), computeAllIndicators(closes)
    - EMA: standard exponential moving average with proper initialization from first N periods
    - RSI: Wilder smoothing method with proper 14-period initialization
    - MACD: (12, 26, 9) with MACD line, signal line, histogram
    - Bollinger Bands: (20, 2) with upper, middle (SMA20), lower
    - Return null when insufficient data for any indicator
    - Write unit tests with known input/output pairs
    - _Requirements: 3.3, 3.4, 3.5, 3.6_

- [x] 3. Price Series Store
  - [x] 3.1 Implement price series collection and storage
    - Create `server/services/priceSeriesStore.js` — collects 1-minute OHLCV candles during market hours from MarketDataService
    - Aggregate 1m candles to 5m, 15m, 1h using standard OHLCV rules (first open, max high, min low, last close, sum volume)
    - Persist to DB every 5 minutes via priceSeriesRepo
    - Load from DB on startup, resume from last timestamp
    - Prune old data: 5 days of 1m, 20 days of 5m, 60 days of 15m, 200 days of 1h
    - Register with scheduler: collectTick every 60s during market hours
    - Handle missing data: interpolate with last known price, zero volume
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6_

- [x] 4. Upgrade Algo Engine to use real indicators
  - [x] 4.1 Refactor algo engine to use TechnicalIndicatorEngine
    - Update `server/services/algoEngine.js` — MomentumBot uses real EMA(9/21/50) from technicalIndicators instead of synthetic derivation
    - Update MeanRevBot to use real RSI(14) from technicalIndicators instead of mapping change% to fake RSI
    - Add MACD and Bollinger Bands as additional inputs to MomentumBot and MeanRevBot
    - AlgoEngine constructor now accepts technicalIndicators and priceSeriesStore as dependencies
    - computeSignals() fetches 15m candle closes from priceSeriesStore, computes indicators, passes to each agent
    - Fallback: if insufficient candle data, use existing synthetic derivation with a "[SYNTHETIC]" flag
    - Update unit tests
    - _Requirements: 3.7, 3.8, 3.9_

- [x] 5. Data Injection Service
  - [x] 5.1 Implement the core data injection service
    - Create `server/services/dataInjection.js` — assembles structured data blocks for LLM agent prompts
    - buildAugmentedPrompt(agentId, userPrompt, context) returns the full augmented prompt string
    - Common market data block: live indices table, options chain summary (top 10 CE/PE by OI), FII/DII flows, VIX with trend and percentile
    - Agent-specific data packages:
      - StructBot: 15m/1h candles (last 20), EMA values, support/resistance levels
      - QuantBot: full options chain (±500 points ATM), max pain, IV percentile, PCR by OI and volume
      - MacroBot: global markets (S&P 500, DXY, yields, crude, gold), USD/INR, SGX Nifty from web data
      - ContrarianBot: OI positioning (PE/CE writing levels), 3-session OI change, sentiment indicators
      - SynthBot: all agent biases + confidence + performance weights + historical accuracy
    - Pre-computed values: PCR (OI and volume), max pain strike, ATM IV percentile
    - Last 5 trade signals with outcomes
    - Format as clearly labeled markdown sections with tables
    - [DATA UNAVAILABLE] markers for missing data
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [x] 6. Agent Performance Tracker
  - [x] 6.1 Implement agent performance tracking and reward system
    - Create `server/services/agentPerformanceTracker.js`
    - recordContributions(signalId, agentBiases, signalDirection) — called after pipeline creates a signal, stores one record per agent in agent_performance table
    - resolveSignal(signalId, outcome, pnl) — called when signal status changes to WIN/LOSS, updates outcome and pnl_contribution for all agents on that signal, then recomputes metrics
    - computeRewardScore(agentId, timeWindow) — implements the reward formula: 0.4×accuracy + 0.3×pnl_norm + 0.2×calibration + 0.1×consensus
    - getPerformanceWeight(agentId) — returns weight clamped to [0.5, 2.0], default 1.0 for <10 signals
    - getLeaderboard() — returns all agents ranked by reward score with metrics
    - _recomputeMetrics(agentId) — recalculates win_rate, correct_calls, avg_confidence, pnl_contribution, reward_score, performance_weight for 7d/30d/all windows
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [x] 7. Agent Sandbox
  - [x] 7.1 Implement agent computation sandbox
    - Create `server/services/agentSandbox.js`
    - computeContext(agentId) returns pre-computed analytics:
      - Market regime classification (trending-bullish, trending-bearish, range-bound, high-vol-expansion, vol-contraction) from 20 sessions of price action + VIX
      - Historical pattern match: find similar VIX/PCR/trend conditions in last 90 days, report win rate
      - Agent's last 5 signal backtest summary (entry, target, SL, actual outcome, P&L)
      - Volatility analysis: IV rank, IV percentile, HV(20), realized vs implied spread, expected move
      - Agent's own performance metrics (win rate, avg P&L, best/worst signal)
    - 5-second timeout per analytics component, skip with [COMPUTATION TIMEOUT] marker
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_

- [x] 8. Mandatory Web Data Package
  - [x] 8.1 Implement always-on web data injection
    - Update `server/services/dataInjection.js` to always build a Web_Data_Package regardless of web search toggle
    - Base package (refreshed every 5min, cached): top 5 news headlines, market sentiment summary, global market data (US futures, European indices, Asian markets)
    - When web search toggle is ON: additional deep searches specific to user prompt appended
    - Include latest FII/DII provisional data from web sources
    - Fallback: "[WEB DATA UNAVAILABLE - Using cached data from {timestamp}]" with last cached data
    - Register scheduler task: refresh base web data every 5 minutes during market hours
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_

- [x] 9. Upgraded Agent System Prompts
  - [x] 9.1 Rewrite all agent system prompts with data usage enforcement
    - Update AGENT_PROMPTS in server/index.js for all 5 LLM agents
    - Add mandatory preamble to every agent: "You MUST reference exact numbers from the DATA BLOCK. Do NOT hallucinate. Cite at least 5 specific values."
    - StructBot: require EMA values, candle highs/lows for S/R, exact price levels from data
    - QuantBot: require PCR, max pain, IV percentile, options chain data from data block
    - MacroBot: require exact global market values from web data package
    - ContrarianBot: require OI change data, PE/CE writing levels from data block
    - SynthBot: require exact agent biases, confidence values, performance weights from data block
    - Update MASTER_SYSTEM_PROMPT to include performance weight instructions
    - Add data-ignorance detection: log warning if response doesn't reference ≥3 numeric values from data block
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_

- [x] 10. Performance Feedback Injection
  - [x] 10.1 Implement historical trade performance feedback to agents
    - Update DataInjectionService to include PAST PERFORMANCE section per agent
    - Last 10 resolved signals this agent contributed to: bias, direction, outcome, P&L
    - Performance summary: "Your recent accuracy: X% over last N signals"
    - Below 40% accuracy warning: "WARNING: Your recent accuracy is below 40%. Recalibrate."
    - Above 70% accuracy praise: "Your recent accuracy is strong at X%."
    - Platform benchmark: overall signal accuracy and average P&L per signal
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

- [x] 11. Pipeline Integration
  - [x] 11.1 Integrate all new services into the analysis pipeline
    - Update `server/routes/analyze.js` createAnalyzeRoute to accept new dependencies: dataInjectionService, agentPerformanceTracker, technicalIndicators, priceSeriesStore
    - Phase 0: Fetch market data + web data + FII/DII (already done, extend with web data package)
    - Phase 1 (LLM agents): Replace `webContext + prompt` with `dataInjectionService.buildAugmentedPrompt(agentId, prompt, context)` for each agent
    - Phase 2 (Algo agents): Pass technicalIndicators computed from priceSeriesStore candles
    - Phase 3 (Master): Include performance weights in master prompt, use weighted consensus
    - After signal creation: Call agentPerformanceTracker.recordContributions()
    - Update server/index.js to instantiate new services and pass to createAnalyzeRoute
    - Register scheduler tasks: price series collection (60s), web data refresh (5min), challenge round (daily at 3:30 PM IST)
    - _Requirements: 1.1, 2.1, 3.7, 4.1, 5.2, 7.1, 8.1, 11.1, 11.2, 11.3, 11.4_

- [x] 12. Competitive Model System and Challenge Runner
  - [x] 12.1 Implement leaderboard and daily challenge rounds
    - Create `server/services/challengeRunner.js` — runs daily at market close (3:30 PM IST)
    - Evaluates all agents' predictions from that day against actual market outcomes
    - Updates reward scores and performance weights
    - Stores round results in challenge_rounds table
    - Create `server/routes/agents.js` — API endpoints:
      - GET /api/agents/performance — all agent metrics
      - GET /api/agents/leaderboard — ranked agent list with scores and weights
      - GET /api/agents/:id/detail — per-agent detail with history
    - Wire routes into server/index.js with auth middleware
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_

- [x] 13. Checkpoint — Ensure all server tests pass
  - Run all server tests, fix any regressions

- [x] 14. Model Performance Dashboard (Frontend)
  - [x] 14.1 Create Agent Performance page and wire into app
    - Create `client/src/pages/AgentPerformancePage.jsx` with:
      - Leaderboard table: rank, agent name, type (LLM/Algo), win rate, total signals, reward score, weight, rank change
      - Per-agent detail view (click to expand): accuracy over time chart, P&L contribution chart, confidence calibration chart, last 20 signal outcomes
      - Challenge round history section (last 10 rounds)
      - System-wide performance summary: overall win rate, total P&L, best/worst agent this week
      - Auto-refresh every 60s during market hours
    - Add API functions to client/src/services/api.js: getAgentPerformance(), getAgentLeaderboard(), getAgentDetail(id)
    - Add route to App.jsx: /agents (protected)
    - Add sidebar nav item: "Agent Performance" with Trophy icon
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

- [x] 15. Final checkpoint — Ensure all tests pass
  - Run all server and client tests, fix any regressions

## Notes

- This builds on top of the existing AlphaDesk production platform (alphadesk-production-platform spec)
- All new services use ES modules and follow the existing dependency injection patterns
- The price series store requires the server to be running during market hours to collect data — first-run will have limited historical data
- Performance tracking is retroactive — it only scores agents after signals resolve (WIN/LOSS)
- The reward function uses a deterministic formula with no randomness for testability
