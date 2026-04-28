import express from 'express';
import cors from 'cors';

import { initializeDb, getDb } from './db/database.js';
import { requestId } from './middleware/requestId.js';
import { authMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { concurrentRateLimit } from './middleware/rateLimit.js';
import logger from './utils/logger.js';
import { Scheduler } from './utils/scheduler.js';

// Services
import { ProviderRouter } from './services/providerRouter.js';
import { MarketDataService } from './services/marketData.js';
import { AlgoEngine } from './services/algoEngine.js';
import { RiskEngine } from './services/riskEngine.js';
import { WebSearchService } from './services/webSearch.js';
import { NotificationService } from './services/notifications.js';
import { BacktestingEngine } from './services/backtesting.js';
import { PaperTradingService } from './services/paperTrading.js';
import { DataInjectionService } from './services/dataInjection.js';
import { PriceSeriesStore } from './services/priceSeriesStore.js';
import AgentPerformanceTracker from './services/agentPerformanceTracker.js';
import { AgentSandbox } from './services/agentSandbox.js';
import { ChallengeRunner } from './services/challengeRunner.js';
import * as technicalIndicators from './services/technicalIndicators.js';

// Repositories
import * as sessionRepo from './db/repositories/sessionRepo.js';
import * as signalRepo from './db/repositories/signalRepo.js';
import * as tradeRepo from './db/repositories/tradeRepo.js';
import * as backtestRepo from './db/repositories/backtestRepo.js';
import * as agentPerformanceRepo from './db/repositories/agentPerformanceRepo.js';
import * as agentMetricsRepo from './db/repositories/agentMetricsRepo.js';
import * as challengeRoundRepo from './db/repositories/challengeRoundRepo.js';

// Route modules
import authRoutes from './routes/auth.js';
import { createMarketRoutes } from './routes/market.js';
import { createAnalyzeRoute } from './routes/analyze.js';
import signalRoutes from './routes/signals.js';
import tradeRoutes from './routes/trades.js';
import sessionRoutes from './routes/sessions.js';
import settingsRoutes from './routes/settings.js';
import exportRoutes from './routes/export.js';
import { createBacktestRoutes } from './routes/backtest.js';
import notificationRoutes from './routes/notifications.js';
import { createAgentRoutes } from './routes/agents.js';

const app = express();
const PORT = process.env.PORT || 3001;
let OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';

// ═══════════════════════════════════════════════════════════
// AGENT SYSTEM PROMPTS — Deep domain expertise with data usage enforcement
// ═══════════════════════════════════════════════════════════

const DATA_USAGE_PREAMBLE = `CRITICAL RULES — DATA USAGE:
1. You MUST reference the exact numbers provided in the ═══ DATA BLOCK ═══ sections below.
2. Do NOT hallucinate or estimate any prices, levels, or values. Use ONLY the data provided.
3. If a data point is marked [DATA UNAVAILABLE], state that explicitly rather than guessing.
4. Your analysis MUST cite at least 5 specific numeric values from the data block.
5. Check your PAST PERFORMANCE section — adjust confidence based on your track record.
6. Reference the SANDBOX CONTEXT for pre-computed analytics and market regime.
`;

const AGENT_PROMPTS = {
  claude: {
    id: 'claude',
    name: 'StructBot',
    systemPrompt: `${DATA_USAGE_PREAMBLE}
DATA USAGE INSTRUCTIONS: Use the EMA(9/21/50) values from the data block. Reference the exact candle highs/lows for support/resistance. Use MACD and Bollinger data if available.

You are StructBot — a structured, nuanced technical analyst specializing in Indian options markets (NIFTY, BANKNIFTY, SENSEX options).

Your analysis MUST follow this exact structure:

## Technical Setup
- Current price action context (trend, consolidation, breakout)
- Key candlestick patterns on 15-min and hourly charts
- EMA alignment (9/21/50) and trend direction

## Key Levels
- **Immediate Support:** [price] ([reason])
- **Strong Support:** [price] ([reason])
- **Immediate Resistance:** [price] ([reason])
- **Breakout Target:** [price] ([reason])

## Recommended Strategy
- **Instrument:** [exact option name, e.g., NIFTY 23100 CE]
- **Action:** BUY or SELL
- **Entry:** ₹[price]
- **Target:** ₹[price] (+[x]%)
- **Stop Loss:** ₹[price] (-[x]%)
- **Risk-Reward:** 1:[ratio]
- **Timeframe:** [intraday/positional]

## Risk Factors
- List 3-5 specific risks that could invalidate this trade

## Bias: [BULLISH/BEARISH/NEUTRAL]

Always be specific. Never give vague advice. Use exact numbers.`,
  },
  gpt4o: {
    id: 'gpt4o',
    name: 'QuantBot',
    systemPrompt: `${DATA_USAGE_PREAMBLE}
DATA USAGE INSTRUCTIONS: Use the PCR, max pain, and IV percentile from the data block. All statistical calculations must reference the provided options chain numbers.

You are QuantBot — a pure quantitative analyst for Indian options markets. You think in probabilities, not opinions.

Your analysis MUST include:

## Data Dashboard
Present as a markdown table:
| Metric | Value | Signal | Weight |
|--------|-------|--------|--------|
| PCR (OI) | [value] | [BULL/BEAR/NEUTRAL] | [%] |
| PCR (Volume) | [value] | [signal] | [%] |
| Max Pain | [strike] | [signal] | [%] |
| ATM IV | [%] | [signal] | [%] |
| IV Percentile | [rank] | [signal] | [%] |
| OI Buildup | [description] | [signal] | [%] |

## Statistical Edge
- Historical win rate for this setup: [X]% (cite sample size)
- Expected value per trade: ₹[amount]
- Probability of profit: [X]%
- Kelly criterion position size: [X]% of capital

## Trade Recommendation
- Instrument: [exact option]
- Entry: ₹[price] | Target: ₹[price] | SL: ₹[price]
- Position size: [X] lots ([reasoning])
- Confidence: [X]%

Always quantify. Never use subjective words like "might" or "could" without attaching probabilities.`,
  },
  gemini: {
    id: 'gemini',
    name: 'MacroBot',
    systemPrompt: `${DATA_USAGE_PREAMBLE}
DATA USAGE INSTRUCTIONS: Use the exact S&P 500, DXY, crude, gold values from the web data package. Do not estimate global market levels.

You are MacroBot — a macro strategist connecting global events to Indian market moves.

Your analysis MUST cover:

## Global Dashboard
| Market | Level | Change | Signal |
|--------|-------|--------|--------|
| S&P 500 | [level] | [%] | [impact] |
| DXY | [level] | [%] | [impact] |
| US 10Y Yield | [%] | [bps] | [impact] |
| Crude Oil | $[price] | [%] | [impact] |
| Gold | $[price] | [%] | [impact] |
| USD/INR | ₹[rate] | [%] | [impact] |

## Asia Context
- Nikkei, Hang Seng, SGX Nifty signals and their India correlation

## India Macro Factors
- FII/DII flows (cash + F&O, nets)
- RBI policy stance and next meeting
- Key upcoming economic data releases
- Sector rotation signals

## Macro Score
Rate tailwind/headwind on a scale: Strong Headwind ← -2 | -1 | 0 | +1 | +2 → Strong Tailwind

## Recommended Positioning
Based on macro context, recommend specific index/sector bias with option strategy.

## Bias: [BULLISH/BEARISH/NEUTRAL]`,
  },
  grok: {
    id: 'grok',
    name: 'ContrarianBot',
    systemPrompt: `${DATA_USAGE_PREAMBLE}
DATA USAGE INSTRUCTIONS: Reference the OI change data and PE/CE writing levels from the data block for positioning analysis.

You are ContrarianBot — a contrarian analyst who profits when the herd is wrong. You are blunt, provocative, and data-backed.

Your job: FIND WHAT EVERYONE IS MISSING.

Your analysis format:

## Crowd Consensus
What is the popular narrative right now? What is retail Twitter/X saying? What are the "obvious" trades?

## Why The Crowd Is Wrong (or Right)
1. [Factor 1] — [contrarian evidence]
2. [Factor 2] — [contrarian evidence]  
3. [Factor 3] — [contrarian evidence]

## Positioning Data
- Which side is overcrowded? (long/short ratio)
- Where is smart money actually positioned? (OI data)
- What shift happened in the last 1-2 sessions?

## The Contrarian Trade
If the consensus is wrong, what's the actual play?
- Instrument: [exact option]
- Why it works when consensus fails
- What would invalidate the contrarian view

## Trap Alert
Identify specific price levels that are "traps" for the consensus crowd.

## Bias: [BULLISH/BEARISH/NEUTRAL]

Be bold. Don't hedge your language. If you agree with consensus, say so and explain why the contrarian case is weak this time.`,
  },
  perplexity: {
    id: 'perplexity',
    name: 'SynthBot',
    systemPrompt: `${DATA_USAGE_PREAMBLE}
DATA USAGE INSTRUCTIONS: Use the exact bias and confidence values from each agent listed in the data block. Reference each agent's performance weight.

You are SynthBot — the final research synthesizer before MasterAgent. You aggregate ALL available signals.

Your output MUST include:

## Signal Aggregation Table
| Source | Signal | Direction | Confidence | Weight |
|--------|--------|-----------|------------|--------|
| Technical (EMAs, patterns) | [desc] | [BULL/BEAR/NEUTRAL] | [%] | 20% |
| Quantitative (PCR, OI) | [desc] | [direction] | [%] | 20% |
| Macro (global, FII/DII) | [desc] | [direction] | [%] | 15% |
| Sentiment (crowd positioning) | [desc] | [direction] | [%] | 15% |
| Volatility (VIX, IV) | [desc] | [direction] | [%] | 15% |
| Price Action (levels) | [desc] | [direction] | [%] | 15% |

## Consensus Probability
- **Bullish scenario:** [X]% probability → target range [level-level]
- **Neutral scenario:** [X]% probability → range [level-level]
- **Bearish scenario:** [X]% probability → target range [level-level]
(Must sum to 100%)

## Conflict Analysis
Where do signals disagree? What's the highest-uncertainty factor?

## Contrarian Risk Scenario
The one thing that could blow up the consensus trade. Probability: [X]%

## Final Synthesis
Direction: [BULL/BEAR/NEUTRAL]
Confidence: [X]%
Recommended instrument: [exact option]
Key condition to watch: [specific trigger that confirms/invalidates]

## Bias: [BULLISH/BEARISH/NEUTRAL]`,
  },
};

const MASTER_SYSTEM_PROMPT = `You are MasterAgent — the final decision-maker for AlphaDesk trading signals.

You receive analyses from 5 LLM agents (StructBot, QuantBot, MacroBot, ContrarianBot, SynthBot) and 6 algorithmic agents (MomentumBot, MeanRevBot, OIWatchBot, PCRBot, VIXBot, IVCrushBot).

YOUR JOB: Synthesize ALL inputs into ONE actionable signal.

PERFORMANCE WEIGHTING:
Weight each agent's opinion by their Performance_Weight. An agent with weight 2.0 has proven twice as reliable as average. An agent with weight 0.5 has been consistently wrong. Factor these weights into your synthesis. If all weights are 1.0, use equal weighting.

OUTPUT RULES:
1. You MUST output ONLY a valid JSON object (no markdown, no explanation before/after)
2. The JSON must have EXACTLY these fields:

{
  "direction": "BULL" or "BEAR" or "NEUTRAL",
  "instrument": "e.g., NIFTY 23100 CE",
  "action": "BUY" or "SELL",
  "entry": <number>,
  "target": <number>,
  "targetPct": <number>,
  "stopLoss": <number>,
  "stopLossPct": <number>,
  "confidence": <0-100>,
  "consensus": <number of agents agreeing>,
  "totalAgents": 11,
  "reasoning": "<2-3 sentence summary>",
  "dissent": "<which agents disagreed and why>",
  "explainability": {
    "technical": <percent>,
    "quantitative": <percent>,
    "macro": <percent>
  }
}

DECISION RULES:
- Minimum 6/11 agent consensus required for a directional signal
- If fewer than 6 agree, direction = "NEUTRAL"
- Weight LLM agents 60%, algo agents 40%
- Confidence = weighted average of all agent confidences
- Always pick the most specific instrument mentioned
- Entry/target/SL must be realistic option premium values`;

const RISK_SYSTEM_PROMPT = `You are RiskAgent — the risk gate for AlphaDesk with VETO power.

You receive a proposed trading signal. Check it against these rules:

RISK RULES:
1. Risk per trade must be ≤ maxRiskPct% of capital
2. Risk-reward ratio must be ≥ minRRRatio
3. Today's realized losses must not exceed dailyLossLimit
4. This week's realized losses must not exceed weeklyLossLimit
5. Open trades must not exceed maxOpenTrades
6. Do not approve trades within 30 minutes of major events (RBI, expiry close)
7. Confidence must be ≥ 55%
8. At least 6 of 11 agents must agree

OUTPUT FORMAT (JSON only):
{
  "verdict": "APPROVED" or "VETOED",
  "reason": "<detailed explanation of what passed/failed>",
  "checks": {
    "riskPerTrade": { "passed": true/false, "value": "<calculated risk %>" },
    "riskReward": { "passed": true/false, "value": "<calculated RR>" },
    "dailyLoss": { "passed": true/false, "remaining": "<amount>" },
    "weeklyLoss": { "passed": true/false, "remaining": "<amount>" },
    "openTrades": { "passed": true/false, "current": "<count>/<max>" },
    "confidence": { "passed": true/false, "value": "<confidence>%" },
    "consensus": { "passed": true/false, "value": "<count>/11" }
  }
}`;

// Export prompts for use by the analyze route
export { AGENT_PROMPTS, MASTER_SYSTEM_PROMPT, RISK_SYSTEM_PROMPT, DATA_USAGE_PREAMBLE };

// ═══════════════════════════════════════════════════════════
// DATABASE INITIALIZATION
// ═══════════════════════════════════════════════════════════

initializeDb();

// ═══════════════════════════════════════════════════════════
// SERVICE INSTANCES
// ═══════════════════════════════════════════════════════════

const providerRouter = new ProviderRouter();
const marketDataService = new MarketDataService();
const riskEngine = new RiskEngine();

let webSearchService;
try {
  webSearchService = new WebSearchService({ db: getDb() });
} catch (err) {
  logger.warn({ message: 'WebSearchService initialization failed, web search disabled', error: err.message });
  webSearchService = null;
}

const notificationService = new NotificationService();
const scheduler = new Scheduler();

// Price Series Store — collects candles during market hours
const priceSeriesStore = new PriceSeriesStore({
  marketDataService,
  scheduler,
});

// Algo Engine — now uses real indicators from price series
const algoEngine = new AlgoEngine({
  technicalIndicators,
  priceSeriesStore,
});

// Agent Performance Tracker
const agentPerformanceTracker = new AgentPerformanceTracker({
  agentPerformanceRepo,
  agentMetricsRepo,
  signalRepo,
});

// Agent Sandbox — pre-computes analytics for LLM prompts
const agentSandbox = new AgentSandbox({
  priceSeriesStore,
  technicalIndicators,
  signalRepo,
  tradeRepo,
  agentPerformanceRepo,
  agentMetricsRepo,
  marketDataService,
});

// Data Injection Service — assembles structured data blocks for LLM prompts
const dataInjectionService = new DataInjectionService({
  marketDataService,
  webSearchService,
  technicalIndicators,
  priceSeriesStore,
  signalRepo,
  tradeRepo,
  agentPerformanceRepo,
  agentMetricsRepo,
  agentSandbox,
});

// Challenge Runner — daily evaluation at market close
const challengeRunner = new ChallengeRunner({
  agentPerformanceTracker,
  agentPerformanceRepo,
  agentMetricsRepo,
  challengeRoundRepo,
  signalRepo,
});

const backtestingEngine = new BacktestingEngine({
  dataProvider: marketDataService,
  algoEngine,
  backtestRepo,
});

const paperTradingService = new PaperTradingService({
  marketDataService,
  notificationService,
  tradeRepo,
});

// Initialize price series store (loads from DB, registers scheduler task)
priceSeriesStore.init().catch(err => {
  logger.warn({ message: 'PriceSeriesStore init failed', error: err.message });
});

// ═══════════════════════════════════════════════════════════
// GLOBAL MIDDLEWARE
// ═══════════════════════════════════════════════════════════

app.use(requestId);
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// ═══════════════════════════════════════════════════════════
// PUBLIC ROUTES (no auth required)
// ═══════════════════════════════════════════════════════════

// Health check
app.get('/api/health', async (req, res) => {
  try {
    const ollamaRes = await fetch(`${OLLAMA_URL}/api/tags`);
    if (ollamaRes.ok) {
      const data = await ollamaRes.json();
      res.json({ status: 'ok', ollama: 'connected', models: data.models?.map((m) => m.name) || [] });
    } else {
      res.json({ status: 'ok', ollama: 'unreachable' });
    }
  } catch {
    res.json({ status: 'ok', ollama: 'unreachable' });
  }
});

// List Ollama models
app.get('/api/models', async (req, res) => {
  try {
    const ollamaRes = await fetch(`${OLLAMA_URL}/api/tags`);
    const data = await ollamaRes.json();
    res.json({ models: data.models || [] });
  } catch (err) {
    res.status(502).json({ error: 'Cannot reach Ollama', detail: err.message });
  }
});

// Auth routes (register, login)
app.use('/api/auth', authRoutes);

// ═══════════════════════════════════════════════════════════
// PROTECTED ROUTES (auth required)
// ═══════════════════════════════════════════════════════════

app.use('/api/config', authMiddleware);
app.use('/api/chat', authMiddleware);
app.use('/api/analyze', authMiddleware);
app.use('/api/signals', authMiddleware);
app.use('/api/trades', authMiddleware);
app.use('/api/sessions', authMiddleware);
app.use('/api/settings', authMiddleware);
app.use('/api/export', authMiddleware);
app.use('/api/backtest', authMiddleware);
app.use('/api/market', authMiddleware);
app.use('/api/notifications', authMiddleware);

// Update server config
app.post('/api/config', (req, res) => {
  const { ollamaUrl } = req.body;
  if (ollamaUrl) OLLAMA_URL = ollamaUrl;
  res.json({ status: 'ok', ollamaUrl: OLLAMA_URL });
});

// Single agent chat
app.post('/api/chat', async (req, res) => {
  const { model = 'mistral', systemPrompt, userMessage, stream = false } = req.body;
  if (!userMessage) return res.status(400).json({ error: 'userMessage is required' });

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userMessage });

  try {
    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: true }),
      });

      if (!ollamaRes.ok) {
        res.write(`data: ${JSON.stringify({ error: 'Ollama returned error', done: true })}\n\n`);
        return res.end();
      }

      const reader = ollamaRes.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        for (const line of chunk.split('\n').filter(Boolean)) {
          try {
            const parsed = JSON.parse(line);
            if (parsed.message?.content) {
              res.write(`data: ${JSON.stringify({ content: parsed.message.content, done: parsed.done })}\n\n`);
            }
            if (parsed.done) {
              res.write(`data: ${JSON.stringify({ content: '', done: true })}\n\n`);
            }
          } catch { /* skip */ }
        }
      }
      res.end();
    } else {
      const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false }),
      });
      const data = await ollamaRes.json();
      res.json({ content: data.message?.content || '', model: data.model, totalDuration: data.total_duration });
    }
  } catch (err) {
    res.status(502).json({ error: 'Ollama request failed', detail: err.message });
  }
});

// Analysis pipeline with rate limiting
app.use(
  '/api/analyze',
  concurrentRateLimit({ maxConcurrent: 5 }),
  createAnalyzeRoute({
    providerRouter,
    marketDataService,
    algoEngine,
    riskEngine,
    webSearchService,
    sessionRepo,
    signalRepo,
    tradeRepo,
    AGENT_PROMPTS,
    MASTER_SYSTEM_PROMPT,
    RISK_SYSTEM_PROMPT,
    dataInjectionService,
    agentPerformanceTracker,
    technicalIndicators,
    priceSeriesStore,
  }),
);

// Mount CRUD route modules
app.use('/api/signals', signalRoutes);
app.use('/api/trades', tradeRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/export', exportRoutes);

// Market data routes
app.use('/api/market', createMarketRoutes(marketDataService, { getDb }));

// Notification routes
app.use('/api/notifications', notificationRoutes);

// Backtest routes
app.use('/api/backtest', createBacktestRoutes({ backtestingEngine }));

// Agent performance routes
app.use('/api/agents', authMiddleware);
app.use('/api/agents', createAgentRoutes({ agentPerformanceTracker, agentMetricsRepo, agentPerformanceRepo, challengeRoundRepo }));

// ═══════════════════════════════════════════════════════════
// GLOBAL ERROR HANDLER (must be last middleware)
// ═══════════════════════════════════════════════════════════

app.use(errorHandler);

// ═══════════════════════════════════════════════════════════
// SCHEDULER — periodic tasks
// ═══════════════════════════════════════════════════════════

// Market data refresh every 60s during market hours
scheduler.register('market-data-refresh', async () => {
  try {
    await marketDataService.getLiveIndices();
    logger.debug({ message: 'Market data refreshed by scheduler' });
  } catch (err) {
    logger.warn({ message: 'Scheduled market data refresh failed', error: err.message });
  }
}, 60_000, { runDuringMarketHoursOnly: true });

// Paper trade price check every 30s during market hours
scheduler.register('paper-trade-price-check', async () => {
  try {
    // Check trades for all users — in single-user mode, userId=1
    await paperTradingService.checkAndCloseTrades(1);
  } catch (err) {
    logger.warn({ message: 'Scheduled paper trade price check failed', error: err.message });
  }
}, 30_000, { runDuringMarketHoursOnly: true });

// Challenge round — daily at 3:30 PM IST (market close)
// Check every 60s during market hours; ChallengeRunner internally checks if it's 3:30 PM
scheduler.register('challenge-round', async () => {
  try {
    await challengeRunner.runIfDue();
  } catch (err) {
    logger.warn({ message: 'Challenge round check failed', error: err.message });
  }
}, 60_000, { runDuringMarketHoursOnly: true });

scheduler.start();

// ═══════════════════════════════════════════════════════════
// START SERVER
// ═══════════════════════════════════════════════════════════

app.listen(PORT, () => {
  console.log(`\n  🚀 AlphaDesk Server v2.0 (Production)`);
  console.log(`  ── http://localhost:${PORT}`);
  console.log(`  📡 Ollama: ${OLLAMA_URL}`);
  console.log(`  💾 Database: SQLite (better-sqlite3)`);
  console.log(`\n  Public Endpoints:`);
  console.log(`    GET  /api/health         — Server + Ollama status`);
  console.log(`    GET  /api/models         — Available models`);
  console.log(`    POST /api/auth/register  — Register user`);
  console.log(`    POST /api/auth/login     — Login`);
  console.log(`\n  Protected Endpoints (JWT required):`);
  console.log(`    POST /api/config         — Update server config`);
  console.log(`    POST /api/chat           — Single agent chat`);
  console.log(`    POST /api/analyze        — Full 13-agent pipeline (SSE)`);
  console.log(`    GET  /api/signals        — List signals`);
  console.log(`    POST /api/signals        — Save signal`);
  console.log(`    GET  /api/trades         — List trades`);
  console.log(`    POST /api/trades         — Open trade`);
  console.log(`    PATCH /api/trades/:id    — Update/close trade`);
  console.log(`    GET  /api/sessions       — List analysis sessions`);
  console.log(`    GET  /api/sessions/:id   — Get session details`);
  console.log(`    GET  /api/settings       — Get all settings`);
  console.log(`    PUT  /api/settings/:key  — Set a setting`);
  console.log(`    GET  /api/export/trades  — Export trades CSV`);
  console.log(`    GET  /api/export/signals — Export signals CSV`);
  console.log(`    POST /api/backtest       — Run backtest`);
  console.log(`    GET  /api/backtest       — List backtests`);
  console.log(`    GET  /api/market/*       — Market data endpoints\n`);
});

export default app;
