# Requirements Document

## Introduction

AlphaDesk is an AI-powered multi-agent trading intelligence platform for Indian options markets (NIFTY, BANKNIFTY, SENSEX). The current prototype features 13 AI agents (5 LLM via Ollama, 6 algorithmic, 2 synthesizers), a React 19 + Vite frontend, and an Express 5 backend. This document specifies the requirements to evolve the prototype into a production-ready platform with multi-provider LLM support, real market data, persistent storage, authentication, agent web capabilities, comprehensive testing, and a fully functional UI.

## Glossary

- **Platform**: The AlphaDesk production system comprising the Client, Server, Database, and all integrated services
- **Client**: The React 19 + Vite frontend application served to the user's browser
- **Server**: The Express 5 backend application that orchestrates agents, manages data, and exposes API endpoints
- **Database**: The persistent storage layer (SQLite via better-sqlite3) replacing in-memory storage
- **LLM_Agent**: One of the five language-model-based analysis agents (StructBot, QuantBot, MacroBot, ContrarianBot, SynthBot)
- **Algo_Agent**: One of the six algorithmic analysis agents (MomentumBot, MeanRevBot, OIWatchBot, PCRBot, VIXBot, IVCrushBot)
- **Master_Agent**: The synthesizer agent that combines all 11 analysis agent outputs into a single trading signal
- **Risk_Agent**: The risk-gating agent with veto power over proposed signals
- **LLM_Provider**: A service that hosts large language models (Ollama, OpenAI, Anthropic, or Google Gemini)
- **Provider_Router**: The Server module responsible for selecting and routing LLM requests to the appropriate LLM_Provider based on configuration
- **Analysis_Pipeline**: The full 13-agent sequential workflow: 5 LLM_Agents → 6 Algo_Agents → Master_Agent → Risk_Agent
- **Signal**: A structured trading recommendation produced by the Master_Agent containing direction, instrument, entry, target, stop-loss, and confidence
- **Trade**: A paper or live trade record opened from a Signal, tracking entry, exit, P&L, and status
- **Market_Data_Service**: The Server module that fetches real-time and historical market data from NSE/BSE data sources
- **Web_Search_Service**: The Server module that performs web searches for current market news and events
- **Web_Scraper_Service**: The Server module that scrapes web pages for market data and sentiment
- **Sensitivity_Setting**: A per-Algo_Agent numeric parameter (1–10) that adjusts the threshold strictness of that agent's signal generation
- **Circuit_Breaker**: A risk mechanism that halts all new trade approvals when cumulative daily losses exceed a configured threshold
- **Near_Expiry_Block**: A risk rule that prevents trade approval within a configurable number of minutes before options expiry
- **Auth_Service**: The Server module handling user authentication via JWT tokens
- **Broker_Adapter**: An abstraction layer for integrating with Indian stock brokers (Zerodha, Angel One) for real order execution
- **Notification_Service**: The Server module that delivers alerts via browser push notifications and optional webhook integrations
- **Backtesting_Engine**: The Server module that replays historical market data through the Analysis_Pipeline to evaluate strategy performance

## Requirements

### Requirement 1: Multi-Provider LLM Integration

**User Story:** As a trader, I want to use multiple LLM providers (Ollama, OpenAI, Anthropic, Google Gemini) for my AI agents, so that I can optimize cost by running local models on my GPU while using cloud APIs as fallback or for higher-quality analysis.

#### Acceptance Criteria

1. THE Provider_Router SHALL support four LLM_Provider types: Ollama (local), OpenAI (ChatGPT), Anthropic (Claude), and Google Gemini
2. WHEN a user configures an LLM_Agent with a specific LLM_Provider and model name, THE Provider_Router SHALL route that agent's requests to the configured LLM_Provider
3. WHEN the configured LLM_Provider for an LLM_Agent is unreachable, THE Provider_Router SHALL attempt the user-configured fallback LLM_Provider
4. THE Server SHALL store API keys for each LLM_Provider in environment variables and validate their presence at startup
5. WHEN a user updates LLM_Provider configuration via the Settings API, THE Server SHALL persist the configuration to the Database
6. THE Client Settings page SHALL display a provider selection dropdown (Ollama, OpenAI, Anthropic, Gemini) and model name input for each LLM_Agent
7. WHEN a user selects a cloud LLM_Provider, THE Client Settings page SHALL display an API key input field for that provider
8. THE Provider_Router SHALL normalize response formats from all LLM_Providers into a uniform internal structure containing content text and usage metadata

### Requirement 2: Agent Web Search and Scraping Capabilities

**User Story:** As a trader, I want each LLM agent to access current market news, events, and real-time web data, so that the agents provide analysis grounded in the latest market conditions rather than stale training data.

#### Acceptance Criteria

1. THE Web_Search_Service SHALL accept a search query and return a list of results containing title, URL, snippet, and publication date
2. WHEN an LLM_Agent is invoked during the Analysis_Pipeline, THE Server SHALL prepend a context block of recent web search results relevant to the user's prompt before sending the prompt to the LLM_Provider
3. THE Web_Scraper_Service SHALL accept a URL and return the extracted text content of the page
4. THE Server SHALL cache web search results for a configurable duration (default 5 minutes) to avoid redundant external requests within the same analysis session
5. IF the Web_Search_Service fails to return results, THEN THE Server SHALL log the error and proceed with the LLM_Agent invocation without web context
6. THE Client Settings page SHALL provide a toggle to enable or disable web search augmentation for the Analysis_Pipeline
7. WHEN web search augmentation is enabled, THE Server SHALL execute searches for market news, FII/DII flows, and index-specific events before running LLM_Agents

### Requirement 3: Real Market Data Integration

**User Story:** As a trader, I want the platform to display real-time NSE/BSE market data instead of hardcoded mock values, so that I can make trading decisions based on actual market conditions.

#### Acceptance Criteria

1. THE Market_Data_Service SHALL fetch real-time price data for NIFTY 50, BANK NIFTY, SENSEX, India VIX, Crude Oil futures, and USD/INR from NSE/BSE data sources
2. THE Market_Data_Service SHALL fetch the full options chain (strike prices, OI, volume, IV, LTP) for NIFTY and BANKNIFTY from NSE data sources
3. WHEN the Client requests market data via the /api/market/live endpoint, THE Server SHALL return the latest cached market prices updated within the last 60 seconds during market hours
4. THE Market_Data_Service SHALL fetch FII/DII daily cash and F&O flow data from NSE/BSE published reports
5. WHEN market hours are outside 9:15 AM to 3:30 PM IST on trading days, THE Market_Data_Service SHALL serve the last available closing data
6. THE Client MarketTicker component SHALL display real-time data from the /api/market/live endpoint instead of MOCK_MARKET_DATA
7. THE Client Dashboard SHALL display real FII/DII flow data from the /api/market/fii-dii endpoint instead of MOCK_FII_DII
8. THE Algo_Agent computations SHALL use real options chain data from the Market_Data_Service instead of randomized simulated values
9. IF the Market_Data_Service fails to fetch data from the primary source, THEN THE Server SHALL return the last successfully cached data and include a staleness indicator in the response

### Requirement 4: Algo Agent Sensitivity Controls

**User Story:** As a trader, I want the algo sensitivity sliders in Settings to affect the actual signal calculations, so that I can tune each algorithmic agent's strictness to match my trading style.

#### Acceptance Criteria

1. WHEN the user adjusts the Sensitivity_Setting for an Algo_Agent, THE Server SHALL receive the updated sensitivity value as part of the analysis request parameters
2. THE Server algo engine SHALL use the Sensitivity_Setting value to scale the threshold for each Algo_Agent's bias determination (higher sensitivity requires stronger indicator readings to produce a directional bias)
3. WHEN Sensitivity_Setting is 1 (loosest), THE Algo_Agent SHALL produce a directional bias for indicator readings that deviate at least 10% from neutral
4. WHEN Sensitivity_Setting is 10 (strictest), THE Algo_Agent SHALL produce a directional bias only for indicator readings that deviate at least 80% from neutral
5. THE Server SHALL include the applied sensitivity value in each Algo_Agent's response payload so the Client can display it

### Requirement 5: Circuit Breaker Implementation

**User Story:** As a trader, I want the circuit breaker to automatically halt trade approvals when my daily losses exceed a threshold, so that I am protected from catastrophic drawdowns during adverse market conditions.

#### Acceptance Criteria

1. WHEN the cumulative realized losses for the current trading day exceed the configured dailyLossLimit, THE Risk_Agent SHALL veto all subsequent signals with reason "Circuit breaker activated"
2. WHILE the Circuit_Breaker is active, THE Client SHALL display a prominent banner indicating that the circuit breaker has been triggered and no new trades will be approved
3. WHEN a new trading day begins (after 9:15 AM IST), THE Circuit_Breaker SHALL reset automatically
4. THE Client Settings page SHALL provide a toggle to enable or disable the Circuit_Breaker feature
5. WHEN the Circuit_Breaker is disabled via Settings, THE Risk_Agent SHALL skip the daily loss limit check during risk evaluation

### Requirement 6: Near-Expiry Trade Blocking

**User Story:** As a trader, I want the platform to block trade approvals near options expiry time, so that I avoid the heightened risk and unpredictable price action in the final minutes before expiry.

#### Acceptance Criteria

1. WHEN a signal is evaluated within the configured blockNearExpiryMinutes before the relevant expiry time (3:30 PM IST on expiry day), THE Risk_Agent SHALL veto the signal with reason "Too close to expiry"
2. THE Client Settings page SHALL provide a numeric input for blockNearExpiryMinutes (default 30 minutes)
3. THE Risk_Agent SHALL determine the relevant expiry day based on the instrument in the signal (weekly expiry for NIFTY on Thursday, BANKNIFTY on Wednesday, SENSEX on Friday)
4. WHEN blockNearExpiryMinutes is set to 0, THE Risk_Agent SHALL skip the near-expiry check

### Requirement 7: Persistent Database Storage

**User Story:** As a trader, I want all my signals, trades, settings, and analysis history to persist across server restarts, so that I do not lose my trading journal and configuration.

#### Acceptance Criteria

1. THE Server SHALL use SQLite (via better-sqlite3) as the persistent storage engine
2. WHEN the Server starts, THE Database SHALL create tables for signals, trades, analysis_sessions, settings, and users if they do not exist
3. THE Server /api/signals endpoints SHALL read from and write to the Database instead of the in-memory signals array
4. THE Server /api/trades endpoints SHALL read from and write to the Database instead of the in-memory trades array
5. THE Server SHALL store each complete Analysis_Pipeline run as an analysis_session record containing the prompt, all agent responses, the master signal, and the risk verdict
6. WHEN the Client loads the Chat page, THE Client SHALL fetch previous analysis sessions from the /api/sessions endpoint and display them in a session history sidebar
7. THE Database SHALL enforce foreign key constraints between trades and their originating signals

### Requirement 8: User Authentication

**User Story:** As a trader, I want to log in with a username and password, so that my trading data and API keys are protected from unauthorized access.

#### Acceptance Criteria

1. THE Auth_Service SHALL support user registration with username, email, and password
2. THE Auth_Service SHALL hash passwords using bcrypt with a minimum cost factor of 10 before storing them in the Database
3. WHEN a user submits valid credentials to the /api/auth/login endpoint, THE Auth_Service SHALL return a JWT access token with a configurable expiration (default 24 hours)
4. WHEN a request to a protected API endpoint lacks a valid JWT token, THE Server SHALL respond with HTTP 401 status
5. THE Client SHALL display a login page when no valid authentication token is present
6. THE Client SHALL store the JWT token in memory (not localStorage) and include it in the Authorization header of all API requests
7. IF a JWT token expires during an active session, THEN THE Client SHALL redirect the user to the login page with a session-expired message

### Requirement 9: Complete Frontend Functionality

**User Story:** As a trader, I want all UI features to be fully functional and polished, so that I can rely on the platform for daily trading analysis without encountering stubbed or broken features.

#### Acceptance Criteria

1. THE Client Dashboard SHALL display real market data, real FII/DII flows, real upcoming events from an events API, and real news from a news API instead of mock data
2. THE Client Dashboard equity curve chart SHALL plot actual cumulative P&L from the user's trade history stored in the Database
3. THE Client Signal Log page SHALL support pagination with configurable page size (default 20 signals per page)
4. THE Client Trade Book page SHALL provide a "Close Trade" button for open trades that prompts for exit price and updates the trade record
5. THE Client Chat page SHALL display a session history sidebar listing previous analysis sessions with timestamps and prompts
6. THE Client SHALL display toast notifications for key events: signal generated, trade opened, trade closed, circuit breaker activated, and API errors
7. THE Client Settings page SHALL validate all numeric inputs (capital, risk percentages, lot sizes) and display inline error messages for invalid values
8. THE Client SHALL be fully responsive and usable on tablet-sized screens (minimum 768px width)

### Requirement 10: Complete Backend API

**User Story:** As a developer, I want all backend endpoints to be fully implemented with proper validation, error handling, and consistent response formats, so that the API is reliable and maintainable.

#### Acceptance Criteria

1. THE Server SHALL validate all request bodies using a schema validation library and return HTTP 400 with descriptive error messages for invalid inputs
2. THE Server SHALL return consistent JSON error responses in the format { error: string, details?: string } for all error conditions
3. THE Server SHALL implement rate limiting on the /api/analyze endpoint (maximum 5 concurrent analysis pipelines per user)
4. THE Server SHALL implement a /api/market/live endpoint returning real-time market prices
5. THE Server SHALL implement a /api/market/options-chain endpoint returning the full options chain for a specified index and expiry
6. THE Server SHALL implement a /api/market/fii-dii endpoint returning FII/DII flow data
7. THE Server SHALL implement a /api/sessions endpoint supporting GET (list with pagination) and GET /:id (single session with full agent responses)
8. THE Server SHALL implement a /api/export/trades endpoint that returns trade data in CSV format
9. THE Server SHALL implement a /api/export/signals endpoint that returns signal data in CSV format
10. WHEN an unhandled exception occurs, THE Server SHALL log the full error stack trace and return HTTP 500 with a generic error message (no internal details exposed)

### Requirement 11: Paper Trading Enhancements

**User Story:** As a trader, I want paper trading to work with real market prices and realistic execution simulation, so that my paper trading results closely approximate real trading outcomes.

#### Acceptance Criteria

1. WHEN a user opens a paper trade, THE Server SHALL record the current real market price from the Market_Data_Service as the entry price
2. THE Server SHALL run a periodic price check (every 30 seconds during market hours) against open paper trades and auto-close trades that hit their target or stop-loss levels
3. WHEN a paper trade is auto-closed by target or stop-loss, THE Notification_Service SHALL send a browser notification to the user
4. THE Server SHALL calculate realistic brokerage and statutory charges (STT, transaction charges, GST, SEBI turnover fee, stamp duty) based on current NSE fee schedules
5. THE Client Trade Book page SHALL display a breakdown of charges for each closed trade (brokerage, STT, other charges, net P&L)
6. THE Client Trade Book page SHALL provide a daily P&L summary view grouped by trading date

### Requirement 12: Broker Integration Abstraction

**User Story:** As a trader, I want the platform to have a broker integration layer ready for Zerodha and Angel One, so that I can transition from paper trading to real trading when I am ready.

#### Acceptance Criteria

1. THE Server SHALL define a Broker_Adapter interface with methods: placeOrder, cancelOrder, getOrderStatus, getPositions, and getHoldings
2. THE Server SHALL implement a PaperBrokerAdapter that fulfills the Broker_Adapter interface using the existing paper trading logic
3. THE Server SHALL implement placeholder ZerodhaBrokerAdapter and AngelOneBrokerAdapter modules that return "not configured" errors until API credentials are provided
4. THE Client Settings page SHALL provide a broker selection dropdown (Paper, Zerodha, Angel One) and credential input fields for each broker
5. WHEN a user selects a real broker and provides valid credentials, THE Server SHALL use the corresponding Broker_Adapter for trade execution instead of the PaperBrokerAdapter

### Requirement 13: Notifications

**User Story:** As a trader, I want to receive real-time notifications for important trading events, so that I can act on signals and monitor trades without constantly watching the screen.

#### Acceptance Criteria

1. THE Notification_Service SHALL support browser push notifications via the Web Push API
2. WHEN a new Signal is generated with Risk_Agent verdict APPROVED, THE Notification_Service SHALL send a notification containing the signal direction, instrument, and confidence
3. WHEN a paper trade hits its target or stop-loss, THE Notification_Service SHALL send a notification containing the trade instrument, exit price, and net P&L
4. WHEN the Circuit_Breaker activates, THE Notification_Service SHALL send a notification indicating that the circuit breaker has been triggered
5. THE Client Settings page SHALL provide a toggle to enable or disable browser notifications
6. THE Client SHALL display an in-app notification center accessible from the sidebar showing the last 50 notifications with timestamps

### Requirement 14: Export and Reporting

**User Story:** As a trader, I want to export my trading data and generate performance reports, so that I can analyze my trading history offline and maintain records for tax purposes.

#### Acceptance Criteria

1. WHEN a user requests a trade export via the /api/export/trades endpoint, THE Server SHALL return a CSV file containing all trade fields (ID, date, instrument, direction, lots, entry, exit, gross P&L, charges, net P&L, status)
2. WHEN a user requests a signal export via the /api/export/signals endpoint, THE Server SHALL return a CSV file containing all signal fields (ID, date, instrument, direction, entry, target, stop-loss, confidence, consensus, risk verdict, status, P&L)
3. THE Client Trade Book page SHALL provide an "Export CSV" button that triggers the trade export download
4. THE Client Signal Log page SHALL provide an "Export CSV" button that triggers the signal export download
5. THE Server /api/export/trades endpoint SHALL support date range filtering via startDate and endDate query parameters

### Requirement 15: Backtesting Engine

**User Story:** As a trader, I want to backtest the AI agent analysis pipeline against historical market data, so that I can evaluate strategy performance before risking capital.

#### Acceptance Criteria

1. THE Backtesting_Engine SHALL accept a date range, an index (NIFTY or BANKNIFTY), and a prompt template as inputs
2. THE Backtesting_Engine SHALL replay historical options chain data through the Algo_Agent computations for each trading day in the specified range
3. WHEN a backtest completes, THE Server SHALL return a summary containing total trades, win rate, total P&L, max drawdown, Sharpe ratio, and profit factor
4. THE Client SHALL provide a Backtesting page accessible from the sidebar with inputs for date range, index, and prompt template
5. THE Client Backtesting page SHALL display backtest results in a table and an equity curve chart
6. THE Server SHALL store backtest results in the Database for future reference

### Requirement 16: Comprehensive Testing

**User Story:** As a developer, I want a comprehensive test suite covering unit tests, integration tests, and end-to-end tests, so that I can confidently make changes without introducing regressions.

#### Acceptance Criteria

1. THE Server SHALL have unit tests for the Provider_Router covering request routing to each LLM_Provider and fallback behavior
2. THE Server SHALL have unit tests for the algo engine verifying that each Algo_Agent produces correct bias values for known indicator inputs at each Sensitivity_Setting level
3. THE Server SHALL have unit tests for the Risk_Agent evaluating correct APPROVED/VETOED verdicts for boundary conditions (risk exactly at limit, RR exactly at minimum)
4. THE Server SHALL have integration tests for each API endpoint verifying correct HTTP status codes, response shapes, and error handling
5. THE Client SHALL have unit tests for each Zustand store verifying state transitions for all actions
6. THE Client SHALL have component tests for SignalCard, TradeModal, and ChatBubble verifying correct rendering for all prop combinations
7. THE Server SHALL have integration tests for the Database layer verifying CRUD operations, foreign key constraints, and migration execution
8. FOR ALL valid Signal objects, serializing to JSON then parsing back SHALL produce an equivalent Signal object (round-trip property)
9. FOR ALL valid Sensitivity_Setting values (1–10), THE Algo_Agent bias output SHALL be one of BULL, BEAR, or NEUTRAL

### Requirement 17: Error Handling and Resilience

**User Story:** As a trader, I want the platform to handle errors gracefully without crashing or losing data, so that I can trust the platform during volatile market conditions when reliability matters most.

#### Acceptance Criteria

1. WHEN an LLM_Provider request times out after 60 seconds, THE Provider_Router SHALL cancel the request and attempt the fallback provider
2. WHEN all LLM_Providers fail for an LLM_Agent during the Analysis_Pipeline, THE Server SHALL mark that agent as errored and continue the pipeline with the remaining agents
3. WHEN fewer than 3 LLM_Agents complete successfully in an Analysis_Pipeline run, THE Server SHALL abort the pipeline and return an error to the Client
4. THE Server SHALL implement structured logging with severity levels (DEBUG, INFO, WARN, ERROR) and include request IDs for traceability
5. WHEN the Database connection fails, THE Server SHALL attempt reconnection with exponential backoff (max 3 retries) before returning an error
6. THE Client SHALL display user-friendly error messages for all API failures and provide a retry action where applicable
7. IF the SSE connection drops during an Analysis_Pipeline run, THEN THE Client SHALL display a connection-lost banner and offer a reconnect option

### Requirement 18: Market Events and News Integration

**User Story:** As a trader, I want the dashboard to show real upcoming market events and live news headlines, so that I can factor scheduled events and breaking news into my trading decisions.

#### Acceptance Criteria

1. THE Server SHALL implement a /api/market/events endpoint returning upcoming market events (expiry dates, RBI policy dates, US economic data releases) sourced from a maintained calendar
2. THE Server SHALL implement a /api/market/news endpoint returning recent market news headlines with source, timestamp, and sentiment classification
3. THE Client Dashboard events section SHALL display data from the /api/market/events endpoint instead of MOCK_EVENTS
4. THE Client Dashboard news section SHALL display data from the /api/market/news endpoint instead of MOCK_NEWS
5. THE Server SHALL refresh news data at a configurable interval (default every 5 minutes)
