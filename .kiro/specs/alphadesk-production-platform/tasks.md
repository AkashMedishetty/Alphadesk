# Implementation Plan: AlphaDesk Production Platform

## Overview

Transform the AlphaDesk prototype into a production-ready platform. The implementation follows an incremental approach: foundational infrastructure first (project setup, database, error handling, auth), then core services (provider router, market data, algo engine, risk engine), then feature services (web search, notifications, backtesting, broker adapters), then frontend updates, and finally comprehensive testing. Each task builds on previous tasks so there is no orphaned code.

## Tasks

- [x] 1. Project setup, dependencies, and server refactoring scaffold
  - [x] 1.1 Install server dependencies and set up project structure
    - Add dependencies to server/package.json: `better-sqlite3`, `bcrypt`, `jsonwebtoken`, `web-push`, `cheerio`, `uuid`
    - Add devDependencies: `vitest`, `supertest`, `fast-check`, `@vitest/coverage-v8`
    - Create directory structure: `server/db/`, `server/db/migrations/`, `server/db/repositories/`, `server/middleware/`, `server/routes/`, `server/services/`, `server/services/providers/`, `server/services/brokers/`, `server/utils/`, `server/__tests__/unit/`, `server/__tests__/integration/`, `server/__tests__/properties/`
    - Add vitest config to server/package.json scripts: `"test": "vitest --run"`, `"test:watch": "vitest"`
    - _Requirements: 7.1, 16.1_

  - [x] 1.2 Install client test dependencies
    - Add devDependencies to client/package.json: `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`, `fast-check`, `playwright`, `@playwright/test`
    - Add vitest config to client/vite.config.js and client/package.json scripts
    - _Requirements: 16.5, 16.6_

  - [x] 1.3 Create utility modules (logger, errors, scheduler)
    - Create `server/utils/logger.js` with structured logging (DEBUG, INFO, WARN, ERROR levels) including timestamps and request IDs
    - Create `server/utils/errors.js` with custom error classes: AppError, ValidationError, AuthenticationError, NotFoundError, RateLimitError, ProviderError
    - Create `server/utils/scheduler.js` with interval-based task runner supporting market-hours-only execution
    - _Requirements: 10.2, 10.10, 17.4_

- [x] 2. Database layer and repositories
  - [x] 2.1 Create SQLite database connection and migration system
    - Create `server/db/database.js` with better-sqlite3 connection, WAL mode, foreign keys enabled
    - Create `server/db/migrations/001_initial.sql` with all 9 tables (users, settings, analysis_sessions, signals, trades, notifications, backtests, market_events, web_search_cache) and indexes
    - Implement migration runner that executes SQL files on startup
    - Implement reconnection with exponential backoff (1s, 2s, 4s, max 3 retries)
    - _Requirements: 7.1, 7.2, 7.7, 17.5_

  - [x] 2.2 Create repository modules for all database tables
    - Create `server/db/repositories/userRepo.js` — CRUD for users table
    - Create `server/db/repositories/settingsRepo.js` — CRUD for settings table (JSON blob per user per key)
    - Create `server/db/repositories/sessionRepo.js` — CRUD for analysis_sessions with pagination
    - Create `server/db/repositories/signalRepo.js` — CRUD for signals with pagination, status filtering, sequential ID generation (SIG-001)
    - Create `server/db/repositories/tradeRepo.js` — CRUD for trades with pagination, status filtering, sequential ID generation (TRD-001), foreign key to signals
    - Create `server/db/repositories/notificationRepo.js` — CRUD for notifications
    - Create `server/db/repositories/backtestRepo.js` — CRUD for backtests
    - _Requirements: 7.3, 7.4, 7.5, 7.7_

  - [ ]* 2.3 Write property test for foreign key constraints (Property 9)
    - **Property 9: Foreign key constraints reject invalid references**
    - **Validates: Requirements 7.7**

  - [ ]* 2.4 Write property test for pagination (Property 12)
    - **Property 12: Pagination returns correct subsets**
    - **Validates: Requirements 9.3, 10.7**

- [x] 3. Authentication system
  - [x] 3.1 Implement auth middleware and auth routes
    - Create `server/middleware/auth.js` — JWT verification middleware extracting user from Authorization: Bearer token, attaching req.user
    - Create `server/routes/auth.js` — POST /api/auth/register (username, email, password), POST /api/auth/login (username, password → JWT token)
    - Use bcrypt with cost factor 10 for password hashing
    - JWT signed with JWT_SECRET env var, default 24h expiration
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [ ]* 3.2 Write property test for password hashing (Property 10)
    - **Property 10: Password hashing produces valid bcrypt hashes**
    - **Validates: Requirements 8.2**

  - [ ]* 3.3 Write property test for invalid JWT tokens (Property 11)
    - **Property 11: Invalid JWT tokens produce 401 responses**
    - **Validates: Requirements 8.4**

- [x] 4. Request validation and error handling middleware
  - [x] 4.1 Create validation middleware and global error handler
    - Create `server/middleware/validate.js` — schema-based request body validation returning HTTP 400 with `{ error, details }` format
    - Create `server/middleware/rateLimit.js` — rate limiting for /api/analyze (max 5 concurrent per user)
    - Add global error handler middleware to Express app (last middleware) using custom error classes
    - Add request ID generation (x-request-id header or crypto.randomUUID)
    - _Requirements: 10.1, 10.2, 10.3, 10.10_

  - [ ]* 4.2 Write property test for validation error responses (Property 13)
    - **Property 13: Invalid request bodies produce consistent error responses**
    - **Validates: Requirements 10.1, 10.2**

- [x] 5. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Provider Router and LLM provider adapters
  - [x] 6.1 Implement LLM provider adapters
    - Create `server/services/providers/ollamaProvider.js` — Ollama API adapter with chat method, 60s timeout, isAvailable check
    - Create `server/services/providers/openaiProvider.js` — OpenAI API adapter with chat method, response normalization
    - Create `server/services/providers/anthropicProvider.js` — Anthropic API adapter with chat method, response normalization
    - Create `server/services/providers/geminiProvider.js` — Google Gemini API adapter with chat method, response normalization
    - Each provider normalizes responses to `{ content, usage: { promptTokens, completionTokens } }`
    - _Requirements: 1.1, 1.4, 1.8_

  - [x] 6.2 Implement Provider Router with fallback logic
    - Create `server/services/providerRouter.js` — routes chat requests to configured provider per agent, implements fallback on failure/timeout (60s), loads config from DB via settingsRepo
    - _Requirements: 1.2, 1.3, 17.1_

  - [ ]* 6.3 Write property test for provider routing and fallback (Property 1)
    - **Property 1: Provider routing dispatches to configured provider and falls back on failure**
    - **Validates: Requirements 1.2, 1.3, 17.1**

  - [ ]* 6.4 Write property test for LLM response normalization (Property 2)
    - **Property 2: LLM response normalization produces uniform structure**
    - **Validates: Requirements 1.8**

  - [ ]* 6.5 Write property test for provider config round-trip (Property 3)
    - **Property 3: Provider configuration database round-trip**
    - **Validates: Requirements 1.5**

- [x] 7. Market Data Service
  - [x] 7.1 Implement Market Data Service
    - Create `server/services/marketData.js` — fetches real-time data from NSE/BSE for NIFTY 50, BANK NIFTY, SENSEX, India VIX, Crude Oil, USD/INR
    - Implement getLiveIndices(), getOptionsChain(index, expiry), getFiiDiiFlows(), isMarketOpen()
    - In-memory cache with 60s TTL during market hours
    - Serve last closing data outside market hours (9:15 AM – 3:30 PM IST)
    - Include staleness indicator when cached data is older than 60s
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.9_

  - [x] 7.2 Create market data API routes
    - Create `server/routes/market.js` — GET /api/market/live, GET /api/market/options-chain, GET /api/market/fii-dii, GET /api/market/events, GET /api/market/news
    - Wire routes into Express app
    - _Requirements: 10.4, 10.5, 10.6, 18.1, 18.2_

  - [ ]* 7.3 Write property test for cache consistency (Property 5)
    - **Property 5: Cache returns consistent data within TTL**
    - **Validates: Requirements 2.4, 3.3**

- [x] 8. Algo Engine with real data and sensitivity
  - [x] 8.1 Implement production Algo Engine
    - Create `server/services/algoEngine.js` — replaces randomized computeAlgoSignals() with real calculations using MarketDataService data
    - Implement sensitivity scaling: threshold scales linearly from 10% deviation at sensitivity=1 to 80% at sensitivity=10
    - Each algo agent (momentum, meanrev, oiwatch, pcr, vix, ivcrush) computes bias from real indicator values
    - Include applied sensitivity value in each agent's response payload
    - _Requirements: 3.8, 4.1, 4.2, 4.3, 4.4, 4.5_

  - [ ]* 8.2 Write property test for algo sensitivity scaling (Property 6)
    - **Property 6: Algo sensitivity scaling determines bias threshold**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 16.9**

- [x] 9. Risk Engine with circuit breaker and near-expiry blocking
  - [x] 9.1 Implement production Risk Engine
    - Create `server/services/riskEngine.js` — extends evaluateRisk() with circuit breaker logic and near-expiry blocking
    - Circuit breaker: veto all signals when circuitBreakerEnabled and todayLoss >= dailyLossLimit, reason "Circuit breaker activated", resets at 9:15 AM IST
    - Near-expiry blocking: determine expiry day (NIFTY=Thursday, BANKNIFTY=Wednesday, SENSEX=Friday), veto if within blockNearExpiryMinutes of 3:30 PM IST on expiry day
    - Preserve existing risk checks (risk per trade, RR ratio, daily/weekly loss, open trades, confidence, consensus)
    - _Requirements: 5.1, 5.3, 5.5, 6.1, 6.2, 6.3, 6.4_

  - [ ]* 9.2 Write property test for circuit breaker (Property 7)
    - **Property 7: Circuit breaker vetoes when active and passes when disabled**
    - **Validates: Requirements 5.1, 5.5**

  - [ ]* 9.3 Write property test for near-expiry blocking (Property 8)
    - **Property 8: Near-expiry blocking with correct expiry day mapping**
    - **Validates: Requirements 6.1, 6.3**

- [x] 10. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Web Search and Scraper Services
  - [x] 11.1 Implement Web Search and Scraper services
    - Create `server/services/webSearch.js` — configurable search API (SerpAPI, Brave Search, DuckDuckGo), 5-minute cache per query using web_search_cache table
    - Create `server/services/webScraper.js` — HTML parsing with cheerio, extracts main content text, strips navigation/ads
    - Graceful degradation: if search fails, log error and proceed without web context
    - _Requirements: 2.1, 2.3, 2.4, 2.5_

  - [ ]* 11.2 Write property test for web search prompt augmentation (Property 4)
    - **Property 4: Web search context augmentation preserves prompt**
    - **Validates: Requirements 2.2**

- [x] 12. Notification Service
  - [x] 12.1 Implement Notification Service
    - Create `server/services/notifications.js` — browser push via web-push package, stores notifications in DB
    - Implement send(userId, notification) and getRecent(userId, limit)
    - Notification types: signal, trade, circuit_breaker, error
    - Send notifications on: approved signal generated, trade auto-closed (target/SL hit), circuit breaker activated
    - _Requirements: 13.1, 13.2, 13.3, 13.4_

- [x] 13. Broker Adapters
  - [x] 13.1 Implement Broker Adapter interface and implementations
    - Create `server/services/brokers/brokerAdapter.js` — interface definition with placeOrder, cancelOrder, getOrderStatus, getPositions, getHoldings
    - Create `server/services/brokers/paperBroker.js` — PaperBrokerAdapter using SQLite-backed paper trading with realistic charge calculation (brokerage, STT, transaction charges, GST, SEBI fee, stamp duty)
    - Create `server/services/brokers/zerodhaBroker.js` — placeholder returning "Broker not configured" errors
    - Create `server/services/brokers/angelOneBroker.js` — placeholder returning "Broker not configured" errors
    - _Requirements: 12.1, 12.2, 12.3_

  - [ ]* 13.2 Write property test for PaperBrokerAdapter (Property 19)
    - **Property 19: PaperBrokerAdapter fulfills BrokerAdapter interface**
    - **Validates: Requirements 12.2**

  - [ ]* 13.3 Write property test for charge calculation (Property 17)
    - **Property 17: Charge calculation components are non-negative and sum correctly**
    - **Validates: Requirements 11.4**

- [x] 14. Paper Trading enhancements and auto-close scheduler
  - [x] 14.1 Implement paper trading with real prices and auto-close
    - Integrate PaperBrokerAdapter with MarketDataService for real entry prices
    - Register scheduler task: price check every 30s during market hours, auto-close trades hitting target/SL
    - Send notifications on auto-close via NotificationService
    - Calculate realistic charges per NSE fee schedule
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

  - [ ]* 14.2 Write property test for auto-close logic (Property 16)
    - **Property 16: Auto-close triggers on target or stop-loss breach**
    - **Validates: Requirements 11.2**

  - [ ]* 14.3 Write property test for daily P&L summary (Property 18)
    - **Property 18: Daily P&L summary groups and sums correctly**
    - **Validates: Requirements 11.6**

- [x] 15. Backtesting Engine
  - [x] 15.1 Implement Backtesting Engine
    - Create `server/services/backtesting.js` — accepts date range, index, prompt template; replays historical options chain data through algo engine for each trading day
    - Compute summary metrics: total trades, win rate, total P&L, max drawdown, Sharpe ratio, profit factor
    - Store results in backtests table
    - _Requirements: 15.1, 15.2, 15.3, 15.6_

  - [ ]* 15.2 Write property test for backtest metrics consistency (Property 21)
    - **Property 21: Backtest summary metrics are mathematically consistent**
    - **Validates: Requirements 15.3**

- [x] 16. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 17. Refactor server/index.js to modular Express app with all routes
  - [x] 17.1 Refactor server/index.js into modular route structure
    - Extract existing endpoints from monolithic server/index.js into route modules
    - Create `server/routes/auth.js` — mount auth routes (already implemented in task 3.1)
    - Create `server/routes/analyze.js` — refactor /api/analyze SSE endpoint to use ProviderRouter, MarketDataService, AlgoEngine, RiskEngine, WebSearchService; implement web search augmentation; store sessions in DB; abort pipeline if fewer than 3 LLM agents succeed
    - Create `server/routes/signals.js` — /api/signals CRUD using signalRepo
    - Create `server/routes/trades.js` — /api/trades CRUD using tradeRepo
    - Create `server/routes/sessions.js` — /api/sessions GET (list with pagination), GET /:id (single session)
    - Create `server/routes/settings.js` — /api/settings CRUD using settingsRepo
    - Create `server/routes/export.js` — /api/export/trades and /api/export/signals CSV endpoints with date range filtering
    - Create `server/routes/backtest.js` — /api/backtest endpoints
    - Update server/index.js to: initialize DB, mount all route modules, apply auth middleware to protected routes, apply validation middleware, apply rate limiting, add global error handler, start scheduler
    - _Requirements: 7.3, 7.4, 7.5, 10.1, 10.2, 10.3, 10.7, 10.8, 10.9, 10.10, 14.1, 14.2, 14.5, 17.2, 17.3_

  - [ ]* 17.2 Write property test for CSV export round-trip (Property 14)
    - **Property 14: CSV export round-trip preserves data**
    - **Validates: Requirements 10.8, 10.9, 14.1, 14.2**

  - [ ]* 17.3 Write property test for trade export date filtering (Property 15)
    - **Property 15: Trade export date range filtering returns correct subset**
    - **Validates: Requirements 14.5**

  - [ ]* 17.4 Write property test for pipeline abort (Property 22)
    - **Property 22: Pipeline aborts when fewer than 3 LLM agents succeed**
    - **Validates: Requirements 17.3**

  - [ ]* 17.5 Write property test for Signal JSON round-trip (Property 20)
    - **Property 20: Signal JSON serialization round-trip**
    - **Validates: Requirements 16.8**

- [x] 18. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Client authentication and API layer updates
  - [x] 19.1 Implement client auth flow and API wrapper
    - Create `client/src/pages/LoginPage.jsx` — login form with username/password, registration link
    - Create `client/src/pages/RegisterPage.jsx` — registration form with username, email, password
    - Create `client/src/stores/authStore.js` — Zustand store for auth state (token in memory, user info), login/logout/register actions
    - Update `client/src/services/api.js` — add centralized fetch wrapper that attaches JWT Authorization header, intercepts 401 responses (redirect to login with "Session expired"), handles errors with toast-friendly messages
    - Update `client/src/App.jsx` — add auth routes, protect routes with auth guard, redirect to login when no token
    - _Requirements: 8.5, 8.6, 8.7, 17.6_

- [x] 20. Client Dashboard with real data
  - [x] 20.1 Update Dashboard to use real API data
    - Update `client/src/components/MarketTicker.jsx` — fetch from /api/market/live instead of MOCK_MARKET_DATA
    - Update `client/src/pages/Dashboard.jsx` — fetch real FII/DII from /api/market/fii-dii, real events from /api/market/events, real news from /api/market/news
    - Update equity curve chart to plot actual cumulative P&L from trade history via /api/trades
    - _Requirements: 3.6, 3.7, 9.1, 9.2, 18.3, 18.4_

- [x] 21. Client Chat page with session history and web search toggle
  - [x] 21.1 Update Chat page with session history and enhanced pipeline
    - Add session history sidebar to ChatRoom.jsx — fetch from /api/sessions, display previous sessions with timestamps and prompts
    - Update runAnalysis in api.js to send web search toggle, algo sensitivities, and circuit breaker settings
    - Handle new SSE events for web search status
    - _Requirements: 7.6, 9.5, 2.6_

- [x] 22. Client Settings page with provider config, broker selection, and all controls
  - [x] 22.1 Update Settings page with full provider and broker configuration
    - Add per-agent provider selection dropdown (Ollama, OpenAI, Anthropic, Gemini) and model name input
    - Add API key input fields shown when cloud provider is selected
    - Add broker selection dropdown (Paper, Zerodha, Angel One) with credential inputs
    - Add web search augmentation toggle
    - Add circuit breaker enable/disable toggle
    - Add blockNearExpiryMinutes numeric input (default 30)
    - Add browser notifications enable/disable toggle
    - Validate all numeric inputs (capital > 0, risk % 0-100, lot sizes > 0) with inline error messages
    - Persist all settings via /api/settings endpoints
    - _Requirements: 1.6, 1.7, 2.6, 5.4, 6.2, 9.7, 12.4, 13.5_

- [x] 23. Client Signal Log and Trade Book enhancements
  - [x] 23.1 Update Signal Log with pagination and export
    - Add pagination to Signal Log page (default 20 per page, configurable page size)
    - Add "Export CSV" button triggering /api/export/signals download
    - _Requirements: 9.3, 14.4_

  - [x] 23.2 Update Trade Book with close trade, charge breakdown, daily P&L, and export
    - Add "Close Trade" button for open trades — prompt for exit price, PATCH /api/trades/:id
    - Display charge breakdown for closed trades (brokerage, STT, other charges, net P&L)
    - Add daily P&L summary view grouped by trading date
    - Add "Export CSV" button triggering /api/export/trades download
    - _Requirements: 9.4, 11.5, 11.6, 14.3_

- [x] 24. Client Notification Center and Backtesting page
  - [x] 24.1 Implement in-app notification center
    - Add notification bell icon to Sidebar with unread count badge
    - Create notification dropdown/panel showing last 50 notifications with timestamps
    - Implement browser push notification subscription via Web Push API
    - _Requirements: 13.5, 13.6_

  - [x] 24.2 Create Backtesting page
    - Create `client/src/pages/BacktestPage.jsx` — inputs for date range, index (NIFTY/BANKNIFTY), prompt template
    - Display results table and equity curve chart (Recharts)
    - Add route to App.jsx and sidebar navigation link
    - _Requirements: 15.4, 15.5_

- [x] 25. Client toast notifications and responsive polish
  - [x] 25.1 Add toast notification system and responsive layout
    - Implement toast notification component for key events: signal generated, trade opened, trade closed, circuit breaker activated, API errors
    - Add circuit breaker banner display when active
    - Ensure responsive layout works at minimum 768px width (tablet)
    - _Requirements: 5.2, 9.6, 9.8, 17.6, 17.7_

- [x] 26. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 27. Zustand store migration to API-backed persistence
  - [x] 27.1 Migrate Zustand stores from localStorage to API persistence
    - Update `client/src/stores/signalStore.js` — remove localStorage persist, fetch/save via /api/signals
    - Update `client/src/stores/tradeStore.js` — remove localStorage persist, fetch/save via /api/trades
    - Update `client/src/stores/settingsStore.js` — remove localStorage persist, fetch/save via /api/settings
    - Update `client/src/stores/chatStore.js` — persist sessions via /api/sessions
    - Server becomes source of truth for all data
    - _Requirements: 7.3, 7.4, 7.5, 7.6_

- [ ] 28. Server integration tests
  - [ ]* 28.1 Write integration tests for auth endpoints
    - Test POST /api/auth/register (valid, duplicate username, missing fields)
    - Test POST /api/auth/login (valid, wrong password, non-existent user)
    - _Requirements: 16.4_

  - [ ]* 28.2 Write integration tests for signals and trades endpoints
    - Test GET/POST /api/signals (CRUD, pagination, filtering)
    - Test GET/POST/PATCH /api/trades (CRUD, close trade, foreign key to signal)
    - _Requirements: 16.4, 16.7_

  - [ ]* 28.3 Write integration tests for market, sessions, and export endpoints
    - Test GET /api/market/* (response shape, cache behavior, staleness indicator)
    - Test GET /api/sessions (pagination, single session with full responses)
    - Test GET /api/export/* (CSV format, date range filtering, empty results)
    - _Requirements: 16.4_

  - [ ]* 28.4 Write integration tests for analyze pipeline
    - Test POST /api/analyze with mocked Ollama (full pipeline, partial agent failures, rate limiting)
    - _Requirements: 16.4_

- [ ] 29. Client unit and component tests
  - [ ]* 29.1 Write unit tests for Zustand stores
    - Test chatStore: createSession, addAgentResponse, setMasterSignal, resetAnalysis, completeSession
    - Test signalStore: addSignal, updateSignal, removeSignal
    - Test tradeStore: addTrade, updateTrade, closeTrade, removeTrade
    - Test settingsStore: updateSetting, toggleAgent, updateAlgoSensitivity
    - _Requirements: 16.5_

  - [ ]* 29.2 Write component tests for SignalCard, TradeModal, and ChatBubble
    - Test SignalCard: BULL/BEAR/NEUTRAL directions, APPROVED/VETOED verdicts, action buttons
    - Test TradeModal: default values from signal, lot adjustment, confirm action
    - Test ChatBubble: LLM agent response rendering, error state
    - _Requirements: 16.6_

- [x] 30. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation at natural breakpoints
- Property tests validate the 22 universal correctness properties from the design document
- The server uses JavaScript (ES modules) throughout — matching the existing codebase
- All 18 requirements are covered across the implementation tasks
- After completing all tasks, only Ollama GPU setup remains for full operation
