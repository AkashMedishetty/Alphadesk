# Design Document: AlphaDesk Production Platform

## Overview

This design transforms the AlphaDesk prototype — a 13-agent AI trading intelligence platform for Indian options markets — into a production-ready system. The current prototype uses Ollama-only LLM inference, in-memory storage, mock market data, and a partially functional UI. The production platform adds multi-provider LLM routing, real NSE/BSE market data, SQLite persistence, user authentication, agent web capabilities, broker integration abstraction, notifications, backtesting, and comprehensive testing.

The architecture preserves the existing React 19 + Vite frontend and Express 5 backend while introducing new server-side modules as ES module services. The system remains a single-user desktop application with optional multi-user support via JWT authentication.

### Key Design Decisions

1. **SQLite over PostgreSQL**: The user runs this locally on a workstation with an NVIDIA A2000/P2000 GPU. SQLite via `better-sqlite3` (synchronous, zero-config) is the right fit — no separate database process, trivial backup (copy one file), and sufficient for single-user workloads.

2. **Provider Router pattern**: Rather than hardcoding Ollama calls, a `ProviderRouter` module abstracts LLM access behind a uniform interface. Each agent can be independently configured to use Ollama, OpenAI, Anthropic, or Gemini, with per-agent fallback chains.

3. **Service layer on the server**: New capabilities (market data, web search, notifications, backtesting) are implemented as independent ES module services under `server/services/`. Each service has a clear interface and can be tested in isolation.

4. **Broker adapter pattern**: A `BrokerAdapter` interface defines order operations. `PaperBrokerAdapter` implements paper trading. `ZerodhaBrokerAdapter` and `AngelOneBrokerAdapter` are placeholder implementations that return "not configured" errors until credentials are provided.

5. **Incremental migration**: The frontend Zustand stores continue to manage UI state, but shift from `localStorage` persistence to API-backed persistence. The server becomes the source of truth for signals, trades, and sessions.

## Architecture

### High-Level System Architecture

```mermaid
graph TB
    subgraph Client["Client (React 19 + Vite)"]
        UI[Pages & Components]
        Stores[Zustand Stores]
        API[API Service Layer]
    end

    subgraph Server["Server (Express 5)"]
        Router[Express Router]
        Auth[Auth Middleware]
        
        subgraph Services["Service Layer"]
            PR[Provider Router]
            MDS[Market Data Service]
            WSS[Web Search Service]
            WScr[Web Scraper Service]
            AE[Algo Engine]
            RE[Risk Engine]
            NS[Notification Service]
            BE[Backtesting Engine]
            BA[Broker Adapters]
        end
        
        subgraph Pipeline["Analysis Pipeline"]
            LLM[LLM Agents x5]
            ALGO[Algo Agents x6]
            MASTER[Master Agent]
            RISK[Risk Agent]
        end
        
        DB[(SQLite via better-sqlite3)]
    end

    subgraph External["External Services"]
        Ollama[Ollama Local]
        OpenAI[OpenAI API]
        Anthropic[Anthropic API]
        Gemini[Google Gemini API]
        NSE[NSE/BSE Data]
        WebAPI[Web Search API]
        Brokers[Zerodha / Angel One]
    end

    UI --> Stores
    Stores --> API
    API -->|HTTP/SSE| Router
    Router --> Auth
    Auth --> Services
    PR --> Ollama
    PR --> OpenAI
    PR --> Anthropic
    PR --> Gemini
    MDS --> NSE
    WSS --> WebAPI
    BA --> Brokers
    Services --> DB
    Pipeline --> PR
    Pipeline --> AE
    Pipeline --> RE
```

### Request Flow: Analysis Pipeline

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    participant WS as Web Search
    participant PR as Provider Router
    participant AE as Algo Engine
    participant MDS as Market Data
    participant DB as SQLite

    C->>S: POST /api/analyze (SSE)
    S->>DB: Create analysis_session
    
    alt Web Search Enabled
        S->>WS: Search market news
        WS-->>S: Search results (cached 5min)
    end
    
    S->>MDS: Get live market data
    MDS-->>S: Real prices + options chain
    
    loop Each LLM Agent
        S-->>C: SSE: agent_start
        S->>PR: Route to configured provider
        PR-->>S: Normalized response
        S->>DB: Store agent response
        S-->>C: SSE: agent_complete
    end
    
    loop Each Algo Agent
        S-->>C: SSE: agent_start
        S->>AE: Compute with real data + sensitivity
        AE-->>S: Algo signal
        S->>DB: Store agent response
        S-->>C: SSE: algo_complete
    end
    
    S-->>C: SSE: agent_start (master)
    S->>PR: Master synthesis
    PR-->>S: Master signal JSON
    S->>DB: Store master signal
    S-->>C: SSE: master_complete
    
    S-->>C: SSE: agent_start (risk)
    S->>S: Risk evaluation (circuit breaker, near-expiry, limits)
    S->>DB: Store risk verdict
    S-->>C: SSE: risk_complete
    
    S->>DB: Complete analysis_session
    S-->>C: SSE: done
```

### Server Directory Structure

```
server/
├── index.js                    # Express app setup, middleware, route mounting
├── package.json
├── db/
│   ├── database.js             # SQLite connection + initialization
│   ├── migrations/
│   │   └── 001_initial.sql     # Table creation DDL
│   └── repositories/
│       ├── signalRepo.js       # Signal CRUD operations
│       ├── tradeRepo.js        # Trade CRUD operations
│       ├── sessionRepo.js      # Analysis session CRUD
│       ├── settingsRepo.js     # User settings CRUD
│       └── userRepo.js         # User account CRUD
├── middleware/
│   ├── auth.js                 # JWT verification middleware
│   ├── validate.js             # Request body schema validation
│   └── rateLimit.js            # Rate limiting middleware
├── routes/
│   ├── auth.js                 # /api/auth/* routes
│   ├── analyze.js              # /api/analyze SSE endpoint
│   ├── signals.js              # /api/signals CRUD
│   ├── trades.js               # /api/trades CRUD
│   ├── sessions.js             # /api/sessions CRUD
│   ├── market.js               # /api/market/* endpoints
│   ├── settings.js             # /api/settings CRUD
│   ├── export.js               # /api/export/* CSV endpoints
│   └── backtest.js             # /api/backtest/* endpoints
├── services/
│   ├── providerRouter.js       # Multi-provider LLM routing
│   ├── providers/
│   │   ├── ollamaProvider.js   # Ollama API adapter
│   │   ├── openaiProvider.js   # OpenAI API adapter
│   │   ├── anthropicProvider.js# Anthropic API adapter
│   │   └── geminiProvider.js   # Google Gemini API adapter
│   ├── marketData.js           # NSE/BSE real-time data fetching
│   ├── webSearch.js            # Web search service
│   ├── webScraper.js           # Web page scraping
│   ├── algoEngine.js           # Algo agents with real data + sensitivity
│   ├── riskEngine.js           # Risk evaluation with circuit breaker
│   ├── notifications.js        # Browser push + in-app notifications
│   ├── backtesting.js          # Historical replay engine
│   └── brokers/
│       ├── brokerAdapter.js    # Interface definition
│       ├── paperBroker.js      # Paper trading implementation
│       ├── zerodhaBroker.js    # Zerodha placeholder
│       └── angelOneBroker.js   # Angel One placeholder
└── utils/
    ├── logger.js               # Structured logging
    ├── errors.js               # Custom error classes
    └── scheduler.js            # Periodic task runner (price checks, data refresh)
```

## Components and Interfaces

### 1. Provider Router (`server/services/providerRouter.js`)

The Provider Router is the central LLM abstraction. It routes requests to the configured provider for each agent, handles fallback, and normalizes responses.

```javascript
// Interface: ProviderRouter
class ProviderRouter {
  /**
   * @param {Object} config - Provider configurations from DB
   *   { agentId: { provider: 'ollama'|'openai'|'anthropic'|'gemini', model: string, fallback: string|null } }
   */
  constructor(config) {}

  /**
   * Send a chat completion request for a specific agent.
   * @param {string} agentId - The agent making the request
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} options - { timeout?: number, stream?: boolean }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number }, provider: string, model: string }>}
   */
  async chat(agentId, messages, options = {}) {}
}
```

Each provider adapter implements:

```javascript
// Interface: LLMProvider
class LLMProvider {
  constructor(apiKey, baseUrl) {}
  
  /**
   * @param {string} model
   * @param {Array<{role: string, content: string}>} messages
   * @param {Object} options - { timeout?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number } }>}
   */
  async chat(model, messages, options = {}) {}
  
  /** @returns {Promise<boolean>} */
  async isAvailable() {}
}
```

**Fallback logic**: When the primary provider for an agent fails (timeout after 60s or connection error), the router tries the configured fallback provider. If the fallback also fails, the agent is marked as errored in the pipeline.

### 2. Market Data Service (`server/services/marketData.js`)

Fetches real-time data from NSE/BSE. Uses an in-memory cache with 60-second TTL during market hours.

```javascript
class MarketDataService {
  /**
   * Get live index prices (NIFTY, BANKNIFTY, SENSEX, VIX, Crude, USDINR)
   * @returns {Promise<Record<string, { price: number, change: number, prevClose: number, timestamp: string }>>}
   */
  async getLiveIndices() {}

  /**
   * Get full options chain for an index
   * @param {string} index - 'NIFTY' | 'BANKNIFTY'
   * @param {string} expiry - Expiry date string (YYYY-MM-DD)
   * @returns {Promise<{ strikes: Array<{ strike: number, ceOI: number, ceVolume: number, ceIV: number, ceLTP: number, peOI: number, peVolume: number, peIV: number, peLTP: number }>, timestamp: string }>}
   */
  async getOptionsChain(index, expiry) {}

  /**
   * Get FII/DII flow data
   * @returns {Promise<{ fii: { cash: number, fo: number }, dii: { cash: number, fo: number }, trend: Array }>}
   */
  async getFiiDiiFlows() {}

  /**
   * Check if currently within market hours (9:15 AM - 3:30 PM IST, trading days)
   * @returns {boolean}
   */
  isMarketOpen() {}
}
```

**Data sources**: NSE India website endpoints for options chain and index data. The service uses HTTP requests with appropriate headers to fetch publicly available data. A staleness indicator is included in responses when cached data is older than 60 seconds.

### 3. Web Search Service (`server/services/webSearch.js`)

```javascript
class WebSearchService {
  /**
   * @param {string} query - Search query
   * @returns {Promise<Array<{ title: string, url: string, snippet: string, publishedDate: string }>>}
   */
  async search(query) {}
}
```

**Implementation**: Uses a configurable search API (e.g., SerpAPI, Brave Search API, or DuckDuckGo). Results are cached for 5 minutes per query to avoid redundant requests within the same analysis session.

### 4. Web Scraper Service (`server/services/webScraper.js`)

```javascript
class WebScraperService {
  /**
   * @param {string} url - URL to scrape
   * @returns {Promise<{ text: string, title: string }>}
   */
  async scrape(url) {}
}
```

**Implementation**: Uses `cheerio` for HTML parsing. Extracts main content text, strips navigation/ads. Respects robots.txt.

### 5. Algo Engine (`server/services/algoEngine.js`)

Replaces the current randomized `computeAlgoSignals()` with real calculations using market data and sensitivity settings.

```javascript
class AlgoEngine {
  /**
   * @param {Object} marketData - Real market data from MarketDataService
   * @param {Object} optionsChain - Real options chain data
   * @param {Object} sensitivities - { momentum: 1-10, meanrev: 1-10, ... }
   * @returns {Record<string, { bias: 'BULL'|'BEAR'|'NEUTRAL', strength: string, confidence: number, reason: string, metrics: Object }>}
   */
  computeSignals(marketData, optionsChain, sensitivities) {}
}
```

**Sensitivity mapping**: Each algo agent uses a threshold that scales linearly from 10% deviation at sensitivity=1 to 80% deviation at sensitivity=10. For example, MomentumBot at sensitivity=5 requires ~45% deviation from neutral EMA alignment to produce a directional bias.

### 6. Risk Engine (`server/services/riskEngine.js`)

Extends the current `evaluateRisk()` with circuit breaker and near-expiry blocking.

```javascript
class RiskEngine {
  /**
   * @param {Object} signal - The proposed trading signal
   * @param {Object} riskParams - User's risk configuration
   * @param {Object} context - { openTrades: Trade[], todayLoss: number, weekLoss: number, circuitBreakerEnabled: boolean, blockNearExpiryMinutes: number }
   * @returns {{ verdict: 'APPROVED'|'VETOED', reason: string, checks: Object }}
   */
  evaluate(signal, riskParams, context) {}
}
```

**Circuit breaker**: When `circuitBreakerEnabled` is true and `todayLoss >= dailyLossLimit`, all signals are vetoed with reason "Circuit breaker activated". Resets at 9:15 AM IST on the next trading day.

**Near-expiry blocking**: Determines the relevant expiry day for the instrument (NIFTY=Thursday, BANKNIFTY=Wednesday, SENSEX=Friday). If current time is within `blockNearExpiryMinutes` of 3:30 PM IST on expiry day, the signal is vetoed.

### 7. Auth Service (`server/middleware/auth.js` + `server/routes/auth.js`)

```javascript
// Routes
// POST /api/auth/register - { username, email, password } → { user }
// POST /api/auth/login    - { username, password } → { token, expiresIn }

// Middleware
function authMiddleware(req, res, next) {
  // Extracts JWT from Authorization: Bearer <token>
  // Verifies signature and expiration
  // Attaches req.user = { id, username }
  // Returns 401 if invalid
}
```

**Password hashing**: bcrypt with cost factor 10. **JWT**: Signed with a server-side secret from environment variable `JWT_SECRET`. Default expiration: 24 hours.

### 8. Notification Service (`server/services/notifications.js`)

```javascript
class NotificationService {
  /**
   * Send a browser push notification
   * @param {number} userId
   * @param {{ title: string, body: string, type: 'signal'|'trade'|'circuit_breaker'|'error' }} notification
   */
  async send(userId, notification) {}

  /**
   * Get recent notifications for a user
   * @param {number} userId
   * @param {number} limit - Default 50
   * @returns {Promise<Array<{ id: number, title: string, body: string, type: string, read: boolean, createdAt: string }>>}
   */
  async getRecent(userId, limit = 50) {}
}
```

**Implementation**: Uses the Web Push API (via `web-push` npm package) for browser push notifications. Also stores notifications in the database for the in-app notification center.

### 9. Broker Adapter (`server/services/brokers/brokerAdapter.js`)

```javascript
// Interface: BrokerAdapter
class BrokerAdapter {
  /** @returns {Promise<{ orderId: string, status: string }>} */
  async placeOrder(order) {}
  
  /** @returns {Promise<{ status: string }>} */
  async cancelOrder(orderId) {}
  
  /** @returns {Promise<{ orderId: string, status: string, filledQty: number, avgPrice: number }>} */
  async getOrderStatus(orderId) {}
  
  /** @returns {Promise<Array<{ instrument: string, qty: number, avgPrice: number, pnl: number }>>} */
  async getPositions() {}
  
  /** @returns {Promise<Array<{ instrument: string, qty: number, avgPrice: number }>>} */
  async getHoldings() {}
}
```

`PaperBrokerAdapter` implements this using the existing paper trading logic backed by SQLite. `ZerodhaBrokerAdapter` and `AngelOneBrokerAdapter` throw "Broker not configured" errors until credentials are provided.

### 10. Backtesting Engine (`server/services/backtesting.js`)

```javascript
class BacktestingEngine {
  /**
   * @param {{ startDate: string, endDate: string, index: 'NIFTY'|'BANKNIFTY', promptTemplate: string }} params
   * @returns {Promise<{ totalTrades: number, winRate: number, totalPnl: number, maxDrawdown: number, sharpeRatio: number, profitFactor: number, trades: Array, equityCurve: Array }>}
   */
  async run(params) {}
}
```

Replays historical options chain data through the algo engine for each trading day. LLM agents are optionally included (expensive) or skipped (algo-only backtest).

### 11. Scheduler (`server/utils/scheduler.js`)

A simple interval-based task runner for periodic operations:

- **Price check** (every 30s during market hours): Check open paper trades against current prices, auto-close on target/SL hit
- **Market data refresh** (every 60s during market hours): Update cached market data
- **News refresh** (every 5 minutes): Fetch latest market news

```javascript
class Scheduler {
  /**
   * @param {string} name - Task identifier
   * @param {Function} fn - Async function to execute
   * @param {number} intervalMs - Interval in milliseconds
   * @param {Object} options - { runDuringMarketHoursOnly?: boolean }
   */
  register(name, fn, intervalMs, options = {}) {}
  
  start() {}
  stop() {}
}
```

## Data Models

### SQLite Schema

```sql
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
  value TEXT NOT NULL,  -- JSON string
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(user_id, key)
);

-- Analysis sessions
CREATE TABLE IF NOT EXISTS analysis_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  prompt TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',  -- running, completed, error
  agent_responses TEXT,  -- JSON: { agentId: { content, bias, ... } }
  master_signal TEXT,    -- JSON: full signal object
  risk_verdict TEXT,     -- JSON: { verdict, reason, checks }
  created_at TEXT DEFAULT (datetime('now')),
  completed_at TEXT
);

-- Signals
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,  -- SIG-001 format
  user_id INTEGER NOT NULL REFERENCES users(id),
  session_id INTEGER REFERENCES analysis_sessions(id),
  direction TEXT NOT NULL,  -- BULL, BEAR, NEUTRAL
  instrument TEXT NOT NULL,
  action TEXT NOT NULL,     -- BUY, SELL
  entry REAL NOT NULL,
  target REAL NOT NULL,
  stop_loss REAL NOT NULL,
  confidence INTEGER NOT NULL,
  consensus INTEGER NOT NULL,
  total_agents INTEGER NOT NULL DEFAULT 11,
  reasoning TEXT,
  dissent TEXT,
  explainability TEXT,  -- JSON: { technical, quantitative, macro }
  risk_verdict TEXT NOT NULL,  -- APPROVED, VETOED
  risk_reason TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE, WIN, LOSS, EXPIRED
  pnl REAL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Trades
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,  -- TRD-001 format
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
  status TEXT NOT NULL DEFAULT 'OPEN',  -- OPEN, WIN, LOSS
  broker TEXT NOT NULL DEFAULT 'paper',  -- paper, zerodha, angelone
  created_at TEXT DEFAULT (datetime('now')),
  closed_at TEXT
);

-- Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  type TEXT NOT NULL,  -- signal, trade, circuit_breaker, error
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
  results TEXT,  -- JSON: full results including equity curve
  created_at TEXT DEFAULT (datetime('now'))
);

-- Market events calendar
CREATE TABLE IF NOT EXISTS market_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_date TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_type TEXT NOT NULL,  -- expiry, rbi, global, earnings
  vix_impact TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Web search cache
CREATE TABLE IF NOT EXISTS web_search_cache (
  query_hash TEXT PRIMARY KEY,
  results TEXT NOT NULL,  -- JSON array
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
```

### Key Data Structures (TypeScript-style for clarity)

```typescript
// Signal object (used throughout the system)
interface Signal {
  id: string;                    // SIG-001
  direction: 'BULL' | 'BEAR' | 'NEUTRAL';
  instrument: string;            // e.g., "NIFTY 23100 CE"
  action: 'BUY' | 'SELL';
  entry: number;
  target: number;
  targetPct: number;
  stopLoss: number;
  stopLossPct: number;
  confidence: number;            // 0-100
  consensus: number;             // agents agreeing
  totalAgents: number;           // always 11
  reasoning: string;
  dissent: string;
  explainability: {
    technical: number;           // percentage
    quantitative: number;
    macro: number;
  };
  riskVerdict: 'APPROVED' | 'VETOED';
  riskReason: string;
  status: 'ACTIVE' | 'WIN' | 'LOSS' | 'EXPIRED';
  pnl: number | null;
  createdAt: string;             // ISO 8601
}

// Trade object
interface Trade {
  id: string;                    // TRD-001
  signalId: string | null;
  instrument: string;
  direction: 'BULL' | 'BEAR';
  action: 'BUY' | 'SELL';
  lots: number;
  lotSize: number;
  entry: number;
  target: number | null;
  stopLoss: number | null;
  exitPrice: number | null;
  grossPnl: number | null;
  brokerage: number;
  stt: number;
  transactionCharges: number;
  gst: number;
  sebiFee: number;
  stampDuty: number;
  netPnl: number | null;
  status: 'OPEN' | 'WIN' | 'LOSS';
  broker: 'paper' | 'zerodha' | 'angelone';
  createdAt: string;
  closedAt: string | null;
}

// Provider configuration (stored in settings)
interface ProviderConfig {
  agentId: string;
  provider: 'ollama' | 'openai' | 'anthropic' | 'gemini';
  model: string;
  fallbackProvider: string | null;
  fallbackModel: string | null;
}

// Risk evaluation result
interface RiskResult {
  verdict: 'APPROVED' | 'VETOED';
  reason: string;
  checks: {
    riskPerTrade: { passed: boolean; value: string };
    riskReward: { passed: boolean; value: string };
    dailyLoss: { passed: boolean; remaining: string };
    weeklyLoss: { passed: boolean; remaining: string };
    openTrades: { passed: boolean; current: string };
    confidence: { passed: boolean; value: string };
    consensus: { passed: boolean; value: string };
    circuitBreaker: { passed: boolean; value: string };
    nearExpiry: { passed: boolean; value: string };
  };
}

// Algo agent output
interface AlgoSignal {
  bias: 'BULL' | 'BEAR' | 'NEUTRAL';
  strength: 'strong' | 'moderate' | 'weak';
  confidence: number;
  reason: string;
  metrics: Record<string, number>;
  sensitivityApplied: number;
}

// Normalized LLM response
interface LLMResponse {
  content: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
  };
  provider: string;
  model: string;
}
```


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Provider routing dispatches to configured provider and falls back on failure

*For any* agent-to-provider configuration mapping and any chat request, the Provider Router SHALL dispatch the request to the agent's configured primary provider. If the primary provider fails or times out (after 60 seconds), the router SHALL attempt the configured fallback provider before marking the agent as errored.

**Validates: Requirements 1.2, 1.3, 17.1**

### Property 2: LLM response normalization produces uniform structure

*For any* valid response from any supported LLM provider (Ollama, OpenAI, Anthropic, Gemini), the Provider Router's normalization step SHALL produce an output object containing a `content` string field and a `usage` object with `promptTokens` and `completionTokens` numeric fields.

**Validates: Requirements 1.8**

### Property 3: Provider configuration database round-trip

*For any* valid provider configuration object (containing agentId, provider, model, fallbackProvider, fallbackModel), persisting it to the database and reading it back SHALL produce an equivalent configuration object.

**Validates: Requirements 1.5**

### Property 4: Web search context augmentation preserves prompt

*For any* user prompt string and any array of web search results, the augmented prompt sent to an LLM agent SHALL contain the web search context block prepended before the original user prompt, and the original user prompt SHALL appear unmodified within the augmented prompt.

**Validates: Requirements 2.2**

### Property 5: Cache returns consistent data within TTL

*For any* cacheable data request (web search query or market data request), a second identical request made within the configured TTL (5 minutes for web search, 60 seconds for market data) SHALL return the same data as the first request without making an external call.

**Validates: Requirements 2.4, 3.3**

### Property 6: Algo sensitivity scaling determines bias threshold

*For any* Algo Agent, any sensitivity value from 1 to 10, and any set of indicator readings, the agent SHALL produce a bias of exactly one of BULL, BEAR, or NEUTRAL. The threshold for producing a directional bias SHALL scale linearly from 10% deviation at sensitivity=1 to 80% deviation at sensitivity=10. The response payload SHALL include the applied sensitivity value matching the input.

**Validates: Requirements 4.2, 4.3, 4.4, 4.5, 16.9**

### Property 7: Circuit breaker vetoes when active and passes when disabled

*For any* signal evaluation where the circuit breaker is enabled and cumulative daily realized losses meet or exceed the configured dailyLossLimit, the Risk Agent SHALL return a VETOED verdict with reason containing "Circuit breaker activated". Conversely, *for any* signal evaluation where the circuit breaker is disabled, the daily loss limit check SHALL be skipped regardless of the cumulative loss amount.

**Validates: Requirements 5.1, 5.5**

### Property 8: Near-expiry blocking with correct expiry day mapping

*For any* signal containing an instrument referencing NIFTY, BANKNIFTY, or SENSEX, the Risk Agent SHALL determine the correct weekly expiry day (NIFTY=Thursday, BANKNIFTY=Wednesday, SENSEX=Friday). *For any* evaluation time within the configured blockNearExpiryMinutes before 3:30 PM IST on the determined expiry day, the Risk Agent SHALL veto the signal with reason containing "Too close to expiry".

**Validates: Requirements 6.1, 6.3**

### Property 9: Foreign key constraints reject invalid references

*For any* trade record referencing a signal_id that does not exist in the signals table, the database SHALL reject the insert operation with a foreign key constraint violation error.

**Validates: Requirements 7.7**

### Property 10: Password hashing produces valid bcrypt hashes

*For any* password string, the Auth Service's hashing function SHALL produce a bcrypt hash string with a cost factor of at least 10, and the resulting hash SHALL verify successfully against the original password using bcrypt's compare function.

**Validates: Requirements 8.2**

### Property 11: Invalid JWT tokens produce 401 responses

*For any* request to a protected API endpoint carrying an invalid JWT token (expired, malformed, wrong signature, or missing), the server SHALL respond with HTTP 401 status code.

**Validates: Requirements 8.4**

### Property 12: Pagination returns correct subsets

*For any* collection of N items (signals or sessions) and any valid page number and page size, the paginated response SHALL return at most pageSize items, the items SHALL be a contiguous subset of the full collection ordered by creation date descending, and the total count SHALL equal N.

**Validates: Requirements 9.3, 10.7**

### Property 13: Invalid request bodies produce consistent error responses

*For any* API endpoint that accepts a request body, and *for any* request body that violates the endpoint's schema (missing required fields, wrong types, out-of-range values), the server SHALL respond with HTTP 400 and a JSON body matching the format `{ error: string, details?: string }`.

**Validates: Requirements 10.1, 10.2**

### Property 14: CSV export round-trip preserves data

*For any* set of trade records, exporting to CSV via the /api/export/trades endpoint and parsing the CSV back SHALL produce records containing all required fields (ID, date, instrument, direction, lots, entry, exit, gross P&L, charges, net P&L, status) with values matching the original records. The same property holds for signal CSV export with its required fields.

**Validates: Requirements 10.8, 10.9, 14.1, 14.2**

### Property 15: Trade export date range filtering returns correct subset

*For any* set of trades with various creation dates and *for any* date range defined by startDate and endDate, the /api/export/trades endpoint SHALL return only trades whose creation date falls within the inclusive range [startDate, endDate].

**Validates: Requirements 14.5**

### Property 16: Auto-close triggers on target or stop-loss breach

*For any* open paper trade with defined target and stop-loss levels, and *for any* market price update, if the current price reaches or exceeds the target level (for BUY trades) or reaches or falls below the stop-loss level, the trade SHALL be automatically closed with the appropriate WIN or LOSS status.

**Validates: Requirements 11.2**

### Property 17: Charge calculation components are non-negative and sum correctly

*For any* closed trade with valid instrument, lots, lot size, entry price, and exit price, each charge component (brokerage, STT, transaction charges, GST, SEBI fee, stamp duty) SHALL be a non-negative number, and net P&L SHALL equal gross P&L minus the sum of all charge components.

**Validates: Requirements 11.4**

### Property 18: Daily P&L summary groups and sums correctly

*For any* set of closed trades spanning multiple trading dates, the daily P&L summary SHALL group trades by their trading date, and the sum of net P&L values within each group SHALL equal the reported daily P&L for that date. The sum of all daily P&L values SHALL equal the total portfolio P&L.

**Validates: Requirements 11.6**

### Property 19: PaperBrokerAdapter fulfills BrokerAdapter interface

*For any* valid order object (containing instrument, action, lots, price), the PaperBrokerAdapter's placeOrder method SHALL return a response with orderId and status fields. The getOrderStatus method SHALL return the order's current status. The getPositions method SHALL reflect the placed order.

**Validates: Requirements 12.2**

### Property 20: Signal JSON serialization round-trip

*For any* valid Signal object (with all required fields: id, direction, instrument, action, entry, target, stopLoss, confidence, consensus, totalAgents, reasoning, dissent, explainability, riskVerdict, status), serializing to JSON and parsing back SHALL produce a deeply equal Signal object.

**Validates: Requirements 16.8**

### Property 21: Backtest summary metrics are mathematically consistent

*For any* set of backtest trade results, the computed summary metrics SHALL satisfy: win rate equals wins divided by total trades, total P&L equals the sum of individual trade P&L values, max drawdown is non-positive, and profit factor equals gross profits divided by gross losses (or infinity when gross losses are zero).

**Validates: Requirements 15.3**

### Property 22: Pipeline aborts when fewer than 3 LLM agents succeed

*For any* analysis pipeline run where fewer than 3 out of 5 LLM agents complete successfully (due to provider failures, timeouts, or errors), the server SHALL abort the pipeline and return an error response to the client instead of proceeding to master synthesis.

**Validates: Requirements 17.3**

## Error Handling

### Server-Side Error Strategy

The server implements a layered error handling approach with custom error classes, structured logging, and consistent client-facing responses.

#### Custom Error Classes (`server/utils/errors.js`)

```javascript
class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
  }
}

class ValidationError extends AppError {
  constructor(message, details) { super(message, 400, details); }
}

class AuthenticationError extends AppError {
  constructor(message = 'Authentication required') { super(message, 401); }
}

class NotFoundError extends AppError {
  constructor(resource) { super(`${resource} not found`, 404); }
}

class RateLimitError extends AppError {
  constructor() { super('Rate limit exceeded', 429); }
}

class ProviderError extends AppError {
  constructor(provider, message) { super(`${provider}: ${message}`, 502); }
}
```

#### Global Error Handler

```javascript
// Mounted as the last middleware in Express
app.use((err, req, res, next) => {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();

  if (err.isOperational) {
    logger.warn({ requestId, error: err.message, statusCode: err.statusCode });
    return res.status(err.statusCode).json({
      error: err.message,
      details: err.details || undefined,
    });
  }

  // Unhandled/programmer errors — log full stack, return generic message
  logger.error({ requestId, error: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});
```

#### Structured Logging (`server/utils/logger.js`)

```javascript
// Severity levels: DEBUG, INFO, WARN, ERROR
// Each log entry includes: timestamp, level, requestId, message, metadata
const logger = {
  debug: (meta) => log('DEBUG', meta),
  info: (meta) => log('INFO', meta),
  warn: (meta) => log('WARN', meta),
  error: (meta) => log('ERROR', meta),
};
```

### Provider Error Handling

| Scenario | Behavior |
|----------|----------|
| Primary provider timeout (60s) | Cancel request, try fallback provider |
| Primary provider connection error | Try fallback provider immediately |
| Fallback provider also fails | Mark agent as errored, continue pipeline |
| All providers fail for an agent | Agent response = error message, pipeline continues |
| Fewer than 3 LLM agents succeed | Abort pipeline, return error to client |
| Master agent JSON parse failure | Use fallback signal builder (consensus-based) |
| Master agent provider failure | Use fallback signal builder |

### Database Error Handling

| Scenario | Behavior |
|----------|----------|
| Connection failure on startup | Retry with exponential backoff (1s, 2s, 4s), max 3 retries |
| Connection failure during request | Return 503 with "Service temporarily unavailable" |
| Foreign key violation | Return 400 with descriptive constraint error |
| Unique constraint violation | Return 409 with "Resource already exists" |
| Migration failure | Log error, prevent server startup |

### SSE Connection Error Handling

| Scenario | Behavior |
|----------|----------|
| Client disconnects mid-pipeline | Server detects closed connection, aborts remaining agent calls |
| Server-side error during SSE | Send `error` event with message, then close stream |
| Network interruption | Client displays connection-lost banner with reconnect option |
| Reconnect after interruption | Client can fetch session status from /api/sessions/:id |

### Client-Side Error Handling

- **API errors**: All API calls go through a centralized fetch wrapper that catches errors and dispatches toast notifications with user-friendly messages and retry actions where applicable.
- **Auth errors (401)**: Intercepted globally — clear auth state, redirect to login with "Session expired" message.
- **Network errors**: Display offline banner, queue retryable operations.
- **SSE drops**: Display connection-lost banner with manual reconnect button. On reconnect, fetch current session state from the sessions API.
- **Validation errors**: Inline error messages on form fields. Numeric inputs validated for range (e.g., capital > 0, risk % between 0-100, lot sizes > 0).

### Rate Limiting

The `/api/analyze` endpoint is rate-limited to 5 concurrent analysis pipelines per user. Additional requests receive HTTP 429 with a `Retry-After` header. This prevents Ollama from being overwhelmed on the local GPU.

## Testing Strategy

### Testing Framework and Tools

| Layer | Framework | Purpose |
|-------|-----------|---------|
| Server unit tests | Vitest | Service logic, pure functions, utilities |
| Server integration tests | Vitest + supertest | API endpoints, DB operations |
| Server property tests | Vitest + fast-check | Universal properties (100+ iterations) |
| Client unit tests | Vitest | Zustand stores, utility functions |
| Client component tests | Vitest + React Testing Library | Component rendering and interaction |
| Client property tests | Vitest + fast-check | Data transformation properties |
| E2E tests | Playwright | Full user workflows |

### Property-Based Testing Configuration

- **Library**: `fast-check` (JavaScript PBT library)
- **Minimum iterations**: 100 per property test
- **Tag format**: `Feature: alphadesk-production-platform, Property {number}: {property_text}`

Each correctness property from the design document maps to exactly one property-based test. The test file references the property number and validates the universal quantification.

### Test Organization

```
server/
├── __tests__/
│   ├── unit/
│   │   ├── providerRouter.test.js
│   │   ├── algoEngine.test.js
│   │   ├── riskEngine.test.js
│   │   ├── chargeCalculator.test.js
│   │   ├── pagination.test.js
│   │   └── csvExport.test.js
│   ├── integration/
│   │   ├── auth.test.js
│   │   ├── signals.test.js
│   │   ├── trades.test.js
│   │   ├── sessions.test.js
│   │   ├── market.test.js
│   │   ├── export.test.js
│   │   └── database.test.js
│   └── properties/
│       ├── providerRouter.prop.js      # Properties 1, 2, 3
│       ├── webSearch.prop.js           # Properties 4, 5
│       ├── algoEngine.prop.js          # Property 6
│       ├── riskEngine.prop.js          # Properties 7, 8
│       ├── database.prop.js            # Property 9
│       ├── auth.prop.js                # Properties 10, 11
│       ├── pagination.prop.js          # Property 12
│       ├── validation.prop.js          # Property 13
│       ├── csvExport.prop.js           # Properties 14, 15
│       ├── paperTrading.prop.js        # Properties 16, 17, 18, 19
│       ├── serialization.prop.js       # Property 20
│       ├── backtesting.prop.js         # Property 21
│       └── pipeline.prop.js            # Property 22
client/
├── src/__tests__/
│   ├── stores/
│   │   ├── chatStore.test.js
│   │   ├── signalStore.test.js
│   │   ├── tradeStore.test.js
│   │   └── settingsStore.test.js
│   ├── components/
│   │   ├── SignalCard.test.jsx
│   │   ├── TradeModal.test.jsx
│   │   ├── ChatBubble.test.jsx
│   │   └── Sidebar.test.jsx
│   └── properties/
│       └── stores.prop.js              # Store state transition properties
```

### Unit Test Coverage Targets

| Module | Key Test Cases |
|--------|---------------|
| Provider Router | Route to each provider type; fallback on primary failure; timeout handling; response normalization |
| Algo Engine | Each agent at sensitivity 1, 5, 10; boundary indicator values; real vs mock data paths |
| Risk Engine | Boundary conditions (risk exactly at limit, RR exactly at minimum); circuit breaker on/off; near-expiry at exact boundary; all checks passing; single check failing |
| Charge Calculator | NIFTY vs BANKNIFTY lot sizes; zero P&L trades; large trades; each charge component |
| Pagination | Page 1, last page, empty collection, page beyond range, page size 1 |
| CSV Export | All fields present; special characters in data; empty collections; date range filtering |
| Auth | Valid/invalid credentials; token generation; token verification; expired tokens |
| Zustand Stores | Each action produces correct state; persistence round-trip; concurrent updates |

### Integration Test Coverage

| Endpoint | Key Test Cases |
|----------|---------------|
| POST /api/auth/register | Valid registration; duplicate username; missing fields |
| POST /api/auth/login | Valid login; wrong password; non-existent user |
| POST /api/analyze | Full pipeline with mocked Ollama; partial agent failures; rate limiting |
| GET/POST /api/signals | CRUD operations; pagination; filtering |
| GET/POST/PATCH /api/trades | CRUD operations; close trade; foreign key to signal |
| GET /api/market/* | Live data shape; cache behavior; staleness indicator |
| GET /api/sessions | Pagination; single session with full responses |
| GET /api/export/* | CSV format; date range filtering; empty results |
| POST /api/backtest | Valid backtest; invalid date range; results storage |

### Component Test Coverage

| Component | Key Test Cases |
|-----------|---------------|
| SignalCard | BULL/BEAR/NEUTRAL directions; APPROVED/VETOED verdicts; compact mode; action buttons |
| TradeModal | Default values from signal; lot adjustment; risk warnings; confirm action |
| ChatBubble | LLM agent response; algo signal card; streaming indicator; error state |
| Sidebar | Navigation active states; collapsed mode; Ollama status indicator |
| SettingsPage | Provider dropdowns; API key fields; sensitivity sliders; validation errors |

### Dual Testing Approach

- **Unit tests** cover specific examples, edge cases, and error conditions. They are fast and focused on individual functions.
- **Property tests** cover universal properties across randomized inputs (100+ iterations). They catch edge cases that example-based tests miss.
- Both are complementary: unit tests verify concrete scenarios, property tests verify general correctness across the input space.
- Avoid writing excessive unit tests for scenarios already covered by property tests. For example, if Property 6 tests algo sensitivity scaling across all values 1-10, individual unit tests for sensitivity=1 and sensitivity=10 are redundant — the property test already covers them.

### E2E Test Scenarios (Playwright)

1. **Full analysis flow**: Login → enter prompt → watch agents respond → see signal card → save signal → open trade
2. **Settings configuration**: Change Ollama URL → test connection → select model → save
3. **Trade lifecycle**: Open trade from signal → view in Trade Book → close trade → verify P&L
4. **Circuit breaker**: Configure low daily loss limit → close losing trades → verify circuit breaker banner
5. **Export**: Generate signals → export CSV → verify file download
