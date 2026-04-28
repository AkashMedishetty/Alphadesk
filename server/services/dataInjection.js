// Data Injection Service — assembles structured data blocks for LLM agent prompts
// Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.1, 9.2, 9.3, 9.4, 9.5

import logger from '../utils/logger.js';

/** Agent ID to role name mapping */
const AGENT_ROLES = {
  claude: 'StructBot',
  gpt4o: 'QuantBot',
  gemini: 'MacroBot',
  grok: 'ContrarianBot',
  perplexity: 'SynthBot',
};

/** Cached web data package */
let _cachedWebDataPackage = null;
let _cachedWebDataTimestamp = 0;
const WEB_DATA_CACHE_TTL_MS = 5 * 60_000; // 5 minutes

/** Format a number with Indian locale and ₹ symbol for prices */
function formatINR(value) {
  if (value == null || isNaN(value)) return '[DATA UNAVAILABLE]';
  return `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Format a number with sign and percentage */
function formatPct(value) {
  if (value == null || isNaN(value)) return '[DATA UNAVAILABLE]';
  const sign = value >= 0 ? '+' : '';
  return `${sign}${Number(value).toFixed(2)}%`;
}

/** Format a plain number */
function formatNum(value, decimals = 2) {
  if (value == null || isNaN(value)) return '[DATA UNAVAILABLE]';
  return Number(value).toFixed(decimals);
}

class DataInjectionService {
  /**
   * @param {Object} deps
   * @param {Object} deps.marketDataService
   * @param {Object} deps.webSearchService
   * @param {Object} deps.technicalIndicators
   * @param {Object} deps.priceSeriesStore
   * @param {Object} deps.signalRepo
   * @param {Object} deps.tradeRepo
   * @param {Object} deps.agentPerformanceRepo
   * @param {Object} deps.agentMetricsRepo
   * @param {Object} [deps.agentSandbox]
   */
  constructor({
    marketDataService,
    webSearchService,
    technicalIndicators,
    priceSeriesStore,
    signalRepo,
    tradeRepo,
    agentPerformanceRepo,
    agentMetricsRepo,
    agentSandbox,
  } = {}) {
    this._marketDataService = marketDataService;
    this._webSearchService = webSearchService;
    this._technicalIndicators = technicalIndicators;
    this._priceSeriesStore = priceSeriesStore;
    this._signalRepo = signalRepo;
    this._tradeRepo = tradeRepo;
    this._agentPerformanceRepo = agentPerformanceRepo;
    this._agentMetricsRepo = agentMetricsRepo;
    this._agentSandbox = agentSandbox;
  }

  /**
   * Build the complete augmented prompt for an LLM agent.
   * @param {string} agentId - e.g. 'claude', 'gpt4o', 'gemini', 'grok', 'perplexity'
   * @param {string} userPrompt - The user's original prompt
   * @param {Object} context - { marketData, optionsChain, fiiDii, webData, algoResults, llmResults, indicators }
   * @returns {Promise<string>} The augmented prompt with all data blocks
   */
  async buildAugmentedPrompt(agentId, userPrompt, context = {}) {
    const sections = [];

    // 1. Common Market Data Block
    try {
      const marketBlock = this._buildMarketDataBlock(context.marketData, context.optionsChain, context.fiiDii);
      sections.push(marketBlock);
    } catch (err) {
      logger.error({ message: 'DataInjection: market data block failed', error: err.message });
      sections.push('## ═══ MARKET DATA ═══\n[DATA UNAVAILABLE]');
    }

    // 2. Web Data Package (always included regardless of web search toggle)
    try {
      const webBlock = this._buildWebDataPackage(context.webData);
      sections.push(webBlock);
    } catch (err) {
      logger.error({ message: 'DataInjection: web data package failed', error: err.message });
      sections.push('## ═══ WEB DATA PACKAGE ═══\n[WEB DATA UNAVAILABLE]');
    }

    // 3. Agent-Specific Data Package
    try {
      const agentPackage = this._buildAgentDataPackage(agentId, context);
      sections.push(agentPackage);
    } catch (err) {
      logger.error({ message: `DataInjection: agent package failed for ${agentId}`, error: err.message });
      sections.push(`## ═══ AGENT DATA PACKAGE ═══\n[DATA UNAVAILABLE]`);
    }

    // 4. Sandbox Context (pre-computed analytics)
    try {
      if (this._agentSandbox) {
        const sandboxContext = await this._agentSandbox.computeContext(agentId);
        sections.push(sandboxContext);
      }
    } catch (err) {
      logger.error({ message: `DataInjection: sandbox context failed for ${agentId}`, error: err.message });
      sections.push('## ═══ SANDBOX CONTEXT ═══\n[DATA UNAVAILABLE]');
    }

    // 5. Performance Feedback (past performance section)
    try {
      const perfFeedback = this._buildPerformanceFeedback(agentId);
      sections.push(perfFeedback);
    } catch (err) {
      logger.error({ message: `DataInjection: performance feedback failed for ${agentId}`, error: err.message });
      sections.push('## ═══ PAST PERFORMANCE ═══\n[DATA UNAVAILABLE]');
    }

    // 6. Last 5 trade signals with outcomes
    try {
      const signalsBlock = this._buildRecentSignals();
      sections.push(signalsBlock);
    } catch (err) {
      logger.error({ message: 'DataInjection: recent signals block failed', error: err.message });
      sections.push('## ═══ RECENT SIGNALS ═══\n[DATA UNAVAILABLE]');
    }

    // Combine all sections + user prompt
    const dataBlock = sections.join('\n\n');
    return `${dataBlock}\n\n## ═══ USER QUERY ═══\n${userPrompt}`;
  }

  /**
   * Build the common market data block (all agents get this).
   * Includes: live indices, options chain summary, FII/DII flows, VIX with trend/percentile.
   */
  _buildMarketDataBlock(marketData, optionsChain, fiiDii) {
    const lines = ['## ═══ MARKET DATA ═══'];

    // Live Indices Table
    lines.push('\n### Live Indices');
    if (marketData) {
      lines.push('| Index | Price | Change% | Prev Close |');
      lines.push('|-------|-------|---------|------------|');
      const indices = ['NIFTY 50', 'BANK NIFTY', 'SENSEX', 'INDIA VIX'];
      for (const idx of indices) {
        const d = marketData[idx];
        if (d && d.price) {
          lines.push(`| ${idx} | ${formatINR(d.price)} | ${formatPct(d.change)} | ${formatINR(d.prevClose)} |`);
        } else {
          lines.push(`| ${idx} | [DATA UNAVAILABLE] | — | — |`);
        }
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // Options Chain Summary (top 10 CE and PE by OI)
    lines.push('\n### Options Chain Summary (Top 10 by OI)');
    if (optionsChain && optionsChain.strikes && optionsChain.strikes.length > 0) {
      const strikes = optionsChain.strikes;

      // Top 10 CE by OI
      const topCE = [...strikes].sort((a, b) => (b.ceOI || 0) - (a.ceOI || 0)).slice(0, 10);
      lines.push('\n**Call (CE) — Top 10 by OI:**');
      lines.push('| Strike | OI | Volume | IV | LTP |');
      lines.push('|--------|-----|--------|-----|------|');
      for (const s of topCE) {
        lines.push(`| ${s.strike} | ${(s.ceOI || 0).toLocaleString('en-IN')} | ${(s.ceVolume || 0).toLocaleString('en-IN')} | ${formatNum(s.ceIV)} | ${formatINR(s.ceLTP)} |`);
      }

      // Top 10 PE by OI
      const topPE = [...strikes].sort((a, b) => (b.peOI || 0) - (a.peOI || 0)).slice(0, 10);
      lines.push('\n**Put (PE) — Top 10 by OI:**');
      lines.push('| Strike | OI | Volume | IV | LTP |');
      lines.push('|--------|-----|--------|-----|------|');
      for (const s of topPE) {
        lines.push(`| ${s.strike} | ${(s.peOI || 0).toLocaleString('en-IN')} | ${(s.peVolume || 0).toLocaleString('en-IN')} | ${formatNum(s.peIV)} | ${formatINR(s.peLTP)} |`);
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // FII/DII Flows
    lines.push('\n### FII/DII Flows');
    if (fiiDii) {
      lines.push(`| Category | Cash (₹ Cr) | F&O (₹ Cr) |`);
      lines.push(`|----------|-------------|-------------|`);
      lines.push(`| FII/FPI | ${formatNum(fiiDii.fii?.cash, 0)} | ${formatNum(fiiDii.fii?.fo, 0)} |`);
      lines.push(`| DII | ${formatNum(fiiDii.dii?.cash, 0)} | ${formatNum(fiiDii.dii?.fo, 0)} |`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // VIX with trend and percentile
    lines.push('\n### VIX Analysis');
    if (marketData && marketData['INDIA VIX'] && marketData['INDIA VIX'].price) {
      const vix = marketData['INDIA VIX'];
      const trend = vix.change > 0 ? '↑ Rising' : vix.change < 0 ? '↓ Falling' : '→ Flat';
      lines.push(`- **Current VIX:** ${formatNum(vix.price)}`);
      lines.push(`- **Change:** ${formatPct(vix.change)}`);
      lines.push(`- **Trend:** ${trend}`);
      lines.push(`- **Prev Close:** ${formatNum(vix.prevClose)}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // Pre-computed values
    lines.push('\n### Pre-Computed Values');
    if (optionsChain && optionsChain.strikes && optionsChain.strikes.length > 0) {
      const computed = this._computePreValues(optionsChain.strikes, marketData);
      lines.push(`- **PCR (OI):** ${formatNum(computed.pcrOI)}`);
      lines.push(`- **PCR (Volume):** ${formatNum(computed.pcrVolume)}`);
      lines.push(`- **Max Pain Strike:** ${computed.maxPain}`);
      lines.push(`- **ATM IV Percentile:** ${computed.atmIVPercentile != null ? formatNum(computed.atmIVPercentile) + '%' : '[DATA UNAVAILABLE]'}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    return lines.join('\n');
  }

  /**
   * Build agent-specific data package based on agent role.
   */
  _buildAgentDataPackage(agentId, context) {
    const role = AGENT_ROLES[agentId];
    const lines = [`## ═══ AGENT DATA PACKAGE (${role || agentId}) ═══`];

    switch (agentId) {
      case 'claude': // StructBot
        this._buildStructBotPackage(lines, context);
        break;
      case 'gpt4o': // QuantBot
        this._buildQuantBotPackage(lines, context);
        break;
      case 'gemini': // MacroBot
        this._buildMacroBotPackage(lines, context);
        break;
      case 'grok': // ContrarianBot
        this._buildContrarianBotPackage(lines, context);
        break;
      case 'perplexity': // SynthBot
        this._buildSynthBotPackage(lines, context);
        break;
      default:
        lines.push('[No specialized data package for this agent]');
    }

    return lines.join('\n');
  }

  /**
   * StructBot: 15m/1h candles (last 20), EMA values, support/resistance levels
   */
  _buildStructBotPackage(lines, context) {
    lines.push('\n### 15-Minute Candles (Last 20)');
    try {
      const candles15m = this._priceSeriesStore?.getCandles('NIFTY', '15m', 20);
      if (candles15m && candles15m.length > 0) {
        lines.push('| Time | Open | High | Low | Close | Volume |');
        lines.push('|------|------|------|-----|-------|--------|');
        for (const c of candles15m.slice(-10)) { // Show last 10 to save tokens
          const time = c.timestamp?.slice(11, 16) || '—';
          lines.push(`| ${time} | ${formatINR(c.open)} | ${formatINR(c.high)} | ${formatINR(c.low)} | ${formatINR(c.close)} | ${c.volume || 0} |`);
        }
        if (candles15m.length > 10) {
          lines.push(`_(showing last 10 of ${candles15m.length} candles)_`);
        }
      } else {
        lines.push('[DATA UNAVAILABLE]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### Hourly Candles (Last 20)');
    try {
      const candles1h = this._priceSeriesStore?.getCandles('NIFTY', '1h', 20);
      if (candles1h && candles1h.length > 0) {
        lines.push('| Time | Open | High | Low | Close |');
        lines.push('|------|------|------|-----|-------|');
        for (const c of candles1h.slice(-10)) {
          const time = c.timestamp?.slice(11, 16) || '—';
          lines.push(`| ${time} | ${formatINR(c.open)} | ${formatINR(c.high)} | ${formatINR(c.low)} | ${formatINR(c.close)} |`);
        }
      } else {
        lines.push('[DATA UNAVAILABLE]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### EMA Values');
    try {
      const closes = this._priceSeriesStore?.getCandles('NIFTY', '15m', 200)?.map(c => c.close);
      if (closes && closes.length >= 9 && this._technicalIndicators) {
        const ema9 = this._technicalIndicators.computeEMA(closes, 9);
        const ema21 = this._technicalIndicators.computeEMA(closes, 21);
        const ema50 = this._technicalIndicators.computeEMA(closes, 50);
        lines.push(`- **EMA(9):** ${ema9 != null ? formatINR(ema9) : '[Insufficient data]'}`);
        lines.push(`- **EMA(21):** ${ema21 != null ? formatINR(ema21) : '[Insufficient data]'}`);
        lines.push(`- **EMA(50):** ${ema50 != null ? formatINR(ema50) : '[Insufficient data]'}`);
      } else {
        lines.push('[DATA UNAVAILABLE — Insufficient candle data]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### Support/Resistance Levels');
    try {
      const candles = this._priceSeriesStore?.getCandles('NIFTY', '15m', 100);
      if (candles && candles.length >= 20) {
        const { support, resistance } = this._computeSupportResistance(candles);
        lines.push(`- **Resistance:** ${resistance.map(r => formatINR(r)).join(', ') || '[DATA UNAVAILABLE]'}`);
        lines.push(`- **Support:** ${support.map(s => formatINR(s)).join(', ') || '[DATA UNAVAILABLE]'}`);
      } else {
        lines.push('[DATA UNAVAILABLE — Insufficient candle data]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }
  }

  /**
   * QuantBot: full options chain (±500 points ATM), max pain, IV percentile, PCR
   */
  _buildQuantBotPackage(lines, context) {
    const { optionsChain, marketData } = context;

    lines.push('\n### Full Options Chain (±500 points ATM)');
    if (optionsChain && optionsChain.strikes && optionsChain.strikes.length > 0 && marketData) {
      const spotPrice = marketData['NIFTY 50']?.price || 0;
      const filtered = optionsChain.strikes.filter(
        s => Math.abs(s.strike - spotPrice) <= 500
      );

      if (filtered.length > 0) {
        lines.push('| Strike | CE OI | CE Vol | CE IV | CE LTP | PE OI | PE Vol | PE IV | PE LTP |');
        lines.push('|--------|-------|--------|-------|--------|-------|--------|-------|--------|');
        for (const s of filtered.slice(0, 20)) { // Limit to 20 rows for token budget
          lines.push(`| ${s.strike} | ${(s.ceOI || 0).toLocaleString('en-IN')} | ${s.ceVolume || 0} | ${formatNum(s.ceIV)} | ${formatINR(s.ceLTP)} | ${(s.peOI || 0).toLocaleString('en-IN')} | ${s.peVolume || 0} | ${formatNum(s.peIV)} | ${formatINR(s.peLTP)} |`);
        }
      } else {
        lines.push('[No strikes within ±500 of ATM]');
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### Options Analytics');
    if (optionsChain && optionsChain.strikes && optionsChain.strikes.length > 0) {
      const computed = this._computePreValues(optionsChain.strikes, marketData);
      lines.push(`- **Max Pain:** ${computed.maxPain}`);
      lines.push(`- **IV Percentile (ATM):** ${computed.atmIVPercentile != null ? formatNum(computed.atmIVPercentile) + '%' : '[DATA UNAVAILABLE]'}`);
      lines.push(`- **PCR (OI):** ${formatNum(computed.pcrOI)}`);
      lines.push(`- **PCR (Volume):** ${formatNum(computed.pcrVolume)}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }
  }

  /**
   * MacroBot: global markets from web data, USD/INR
   */
  _buildMacroBotPackage(lines, context) {
    const { webData, marketData } = context;

    lines.push('\n### Global Markets');
    if (webData && webData.globalMarkets) {
      const gm = webData.globalMarkets;
      lines.push('| Market | Value | Change% |');
      lines.push('|--------|-------|---------|');
      const markets = [
        ['S&P 500', gm.sp500],
        ['DXY (Dollar Index)', gm.dxy],
        ['US 10Y Yield', gm.us10y],
        ['Crude Oil', gm.crude],
        ['Gold', gm.gold],
      ];
      for (const [name, data] of markets) {
        if (data) {
          lines.push(`| ${name} | ${formatNum(data.price || data.value)} | ${formatPct(data.change)} |`);
        } else {
          lines.push(`| ${name} | [DATA UNAVAILABLE] | — |`);
        }
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### USD/INR');
    if (marketData && marketData['USD/INR'] && marketData['USD/INR'].price) {
      const usd = marketData['USD/INR'];
      lines.push(`- **Rate:** ${formatNum(usd.price, 4)}`);
      lines.push(`- **Change:** ${formatPct(usd.change)}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### SGX Nifty');
    if (webData && webData.sgxNifty) {
      lines.push(`- **Level:** ${formatINR(webData.sgxNifty.price || webData.sgxNifty.value)}`);
      lines.push(`- **Change:** ${formatPct(webData.sgxNifty.change)}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }
  }

  /**
   * ContrarianBot: OI positioning, 3-session OI change, sentiment indicators
   */
  _buildContrarianBotPackage(lines, context) {
    const { optionsChain } = context;

    lines.push('\n### OI Positioning');
    if (optionsChain && optionsChain.strikes && optionsChain.strikes.length > 0) {
      const strikes = optionsChain.strikes;
      // Find max CE OI (resistance) and max PE OI (support)
      const maxCE = strikes.reduce((max, s) => (s.ceOI || 0) > (max.ceOI || 0) ? s : max, strikes[0]);
      const maxPE = strikes.reduce((max, s) => (s.peOI || 0) > (max.peOI || 0) ? s : max, strikes[0]);

      lines.push(`- **Max CE OI (Resistance):** ${maxCE.strike} (OI: ${(maxCE.ceOI || 0).toLocaleString('en-IN')})`);
      lines.push(`- **Max PE OI (Support):** ${maxPE.strike} (OI: ${(maxPE.peOI || 0).toLocaleString('en-IN')})`);

      // Top 5 CE writing levels
      const topCEWriting = [...strikes].sort((a, b) => (b.ceOI || 0) - (a.ceOI || 0)).slice(0, 5);
      lines.push('\n**Top CE Writing Levels:**');
      for (const s of topCEWriting) {
        lines.push(`  - ${s.strike}: OI ${(s.ceOI || 0).toLocaleString('en-IN')}`);
      }

      // Top 5 PE writing levels
      const topPEWriting = [...strikes].sort((a, b) => (b.peOI || 0) - (a.peOI || 0)).slice(0, 5);
      lines.push('\n**Top PE Writing Levels:**');
      for (const s of topPEWriting) {
        lines.push(`  - ${s.strike}: OI ${(s.peOI || 0).toLocaleString('en-IN')}`);
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### 3-Session OI Change');
    // OI change data would come from context if available
    if (context.oiChangeData && context.oiChangeData.length > 0) {
      lines.push('| Session | CE OI Change | PE OI Change | Net |');
      lines.push('|---------|-------------|-------------|------|');
      for (const session of context.oiChangeData.slice(-3)) {
        lines.push(`| ${session.date || '—'} | ${(session.ceChange || 0).toLocaleString('en-IN')} | ${(session.peChange || 0).toLocaleString('en-IN')} | ${(session.net || 0).toLocaleString('en-IN')} |`);
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    lines.push('\n### Sentiment Indicators');
    if (optionsChain && optionsChain.strikes) {
      const computed = this._computePreValues(optionsChain.strikes, context.marketData);
      const pcr = computed.pcrOI;
      let sentiment = 'Neutral';
      if (pcr > 1.3) sentiment = 'Extremely Bullish (high PE writing)';
      else if (pcr > 1.0) sentiment = 'Moderately Bullish';
      else if (pcr < 0.7) sentiment = 'Extremely Bearish (high CE writing)';
      else if (pcr < 1.0) sentiment = 'Moderately Bearish';
      lines.push(`- **PCR Sentiment:** ${sentiment} (PCR: ${formatNum(pcr)})`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }
  }

  /**
   * SynthBot: all agent biases + confidence + performance weights + historical accuracy
   */
  _buildSynthBotPackage(lines, context) {
    lines.push('\n### Agent Biases & Confidence');
    if (context.llmResults || context.algoResults) {
      lines.push('| Agent | Bias | Confidence | Perf. Weight |');
      lines.push('|-------|------|------------|--------------|');

      // LLM results
      if (context.llmResults) {
        for (const [id, result] of Object.entries(context.llmResults)) {
          const weight = this._getAgentWeight(id);
          lines.push(`| ${AGENT_ROLES[id] || id} | ${result.bias || 'N/A'} | ${result.confidence || 'N/A'}% | ${formatNum(weight)} |`);
        }
      }

      // Algo results
      if (context.algoResults) {
        for (const [id, result] of Object.entries(context.algoResults)) {
          const weight = this._getAgentWeight(id);
          lines.push(`| ${id} | ${result.bias || 'N/A'} | ${result.confidence || 'N/A'}% | ${formatNum(weight)} |`);
        }
      }
    } else {
      lines.push('[DATA UNAVAILABLE — No agent results yet]');
    }

    lines.push('\n### Historical Accuracy (All Agents)');
    try {
      const leaderboard = this._agentMetricsRepo?.getLeaderboard?.('all');
      if (leaderboard && leaderboard.length > 0) {
        lines.push('| Agent | Win Rate | Total Signals | Reward Score |');
        lines.push('|-------|----------|---------------|--------------|');
        for (const m of leaderboard) {
          lines.push(`| ${m.agentId} | ${m.winRate != null ? formatNum(m.winRate * 100) + '%' : 'N/A'} | ${m.totalSignals || 0} | ${formatNum(m.rewardScore)} |`);
        }
      } else {
        lines.push('[Insufficient performance data]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }
  }

  /**
   * Build the web data package (always included regardless of web search toggle).
   * Contains: news headlines, global market data, sentiment summary.
   */
  _buildWebDataPackage(webData) {
    const lines = ['## ═══ WEB DATA PACKAGE ═══'];

    if (!webData && _cachedWebDataPackage) {
      const age = Date.now() - _cachedWebDataTimestamp;
      const timestamp = new Date(_cachedWebDataTimestamp).toISOString();
      lines.push(`[WEB DATA UNAVAILABLE - Using cached data from ${timestamp}]`);
      webData = _cachedWebDataPackage;
    }

    if (!webData) {
      lines.push('[WEB DATA UNAVAILABLE]');
      return lines.join('\n');
    }

    // Cache the web data
    _cachedWebDataPackage = webData;
    _cachedWebDataTimestamp = Date.now();

    // News headlines
    lines.push('\n### Market News Headlines');
    if (webData.headlines && webData.headlines.length > 0) {
      for (let i = 0; i < Math.min(5, webData.headlines.length); i++) {
        const h = webData.headlines[i];
        lines.push(`${i + 1}. **${h.title || h}**${h.snippet ? ` — ${h.snippet}` : ''}`);
      }
    } else if (webData.searchResults && webData.searchResults.length > 0) {
      for (let i = 0; i < Math.min(5, webData.searchResults.length); i++) {
        const r = webData.searchResults[i];
        lines.push(`${i + 1}. **${r.title}** — ${r.snippet || ''}`);
      }
    } else {
      lines.push('[No recent headlines available]');
    }

    // Market sentiment summary
    lines.push('\n### Market Sentiment');
    if (webData.sentiment) {
      lines.push(`- **Overall:** ${webData.sentiment}`);
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // Global markets
    lines.push('\n### Global Markets (Web-Sourced)');
    if (webData.globalMarkets) {
      const gm = webData.globalMarkets;
      lines.push('| Market | Value | Change% |');
      lines.push('|--------|-------|---------|');
      const markets = [
        ['S&P 500', gm.sp500],
        ['DXY', gm.dxy],
        ['US 10Y Yield', gm.us10y],
        ['Crude Oil', gm.crude],
        ['Gold', gm.gold],
        ['US Futures', gm.usFutures],
        ['European Indices', gm.europe],
        ['Asian Markets', gm.asia],
      ];
      for (const [name, data] of markets) {
        if (data) {
          lines.push(`| ${name} | ${formatNum(data.price || data.value)} | ${formatPct(data.change)} |`);
        }
      }
    } else {
      lines.push('[DATA UNAVAILABLE]');
    }

    // FII/DII provisional from web
    if (webData.fiiDiiProvisional) {
      lines.push('\n### FII/DII Provisional (Web)');
      const fd = webData.fiiDiiProvisional;
      lines.push(`- FII Net: ${formatNum(fd.fiiNet, 0)} Cr`);
      lines.push(`- DII Net: ${formatNum(fd.diiNet, 0)} Cr`);
    }

    return lines.join('\n');
  }

  /**
   * Build performance feedback section for an agent (Task 10.1).
   * Shows last 10 resolved signals, accuracy, warnings/praise.
   */
  _buildPerformanceFeedback(agentId) {
    const lines = ['## ═══ PAST PERFORMANCE ═══'];

    // Get last 10 resolved signals for this agent
    let records = [];
    try {
      records = this._agentPerformanceRepo?.findByAgent?.(agentId, { limit: 20 }) || [];
    } catch {
      lines.push('[DATA UNAVAILABLE]');
      return lines.join('\n');
    }

    const resolvedRecords = records.filter(r => r.outcome != null);

    if (resolvedRecords.length === 0) {
      lines.push('No resolved signals yet for this agent.');
      return lines.join('\n');
    }

    // Show last 10 resolved signals
    const last10 = resolvedRecords.slice(0, 10);
    lines.push('\n### Last 10 Resolved Signals');
    lines.push('| # | Your Bias | Signal Direction | Outcome | P&L |');
    lines.push('|---|-----------|-----------------|---------|-----|');
    for (let i = 0; i < last10.length; i++) {
      const r = last10[i];
      lines.push(`| ${i + 1} | ${r.agentBias} | ${r.signalDirection} | ${r.outcome} | ${r.pnlContribution != null ? r.pnlContribution.toFixed(2) : '-'} |`);
    }

    // Performance summary
    const totalResolved = resolvedRecords.length;
    const wins = resolvedRecords.filter(r => r.outcome === 'WIN').length;
    const accuracy = totalResolved > 0 ? ((wins / totalResolved) * 100) : 0;

    lines.push(`\n### Performance Summary`);
    lines.push(`- **Your recent accuracy:** ${accuracy.toFixed(1)}% over last ${totalResolved} signals`);

    // Accuracy warnings/praise
    if (accuracy < 40 && totalResolved >= 10) {
      lines.push(`\n⚠️ **WARNING:** Your recent accuracy is below 40%. Recalibrate your analysis. Consider being more conservative with confidence levels.`);
    } else if (accuracy > 70 && totalResolved >= 10) {
      lines.push(`\n✅ Your recent accuracy is strong at ${accuracy.toFixed(1)}%. Maintain your analytical approach but remain vigilant for regime changes.`);
    }

    // Platform benchmark
    try {
      const leaderboard = this._agentMetricsRepo?.getLeaderboard?.('all') || [];
      if (leaderboard.length > 0) {
        const totalPlatformSignals = leaderboard.reduce((s, m) => s + (m.totalSignals || 0), 0);
        const avgWinRate = leaderboard.reduce((s, m) => s + (m.winRate || 0), 0) / leaderboard.length;
        const avgPnl = leaderboard.reduce((s, m) => s + (m.pnlContribution || 0), 0) / leaderboard.length;
        lines.push(`\n### Platform Benchmark`);
        lines.push(`- Overall platform accuracy: ${(avgWinRate * 100).toFixed(1)}%`);
        lines.push(`- Average P&L per agent: ${avgPnl.toFixed(2)}`);
      }
    } catch {
      // Skip benchmark if unavailable
    }

    return lines.join('\n');
  }

  /**
   * Build the recent signals section (last 5 trade signals with outcomes).
   */
  _buildRecentSignals() {
    const lines = ['## ═══ RECENT SIGNALS ═══'];

    try {
      // Get recent signals — use findByUser with a high-level query
      // signalRepo.findByUser returns paginated results
      const result = this._signalRepo?.findByUser?.(1, { page: 1, pageSize: 5 });
      const signals = result?.items;

      if (signals && signals.length > 0) {
        lines.push('| # | Direction | Instrument | Entry | Exit | P&L | Status |');
        lines.push('|---|-----------|------------|-------|------|-----|--------|');
        for (let i = 0; i < signals.length; i++) {
          const s = signals[i];
          lines.push(`| ${i + 1} | ${s.direction || '—'} | ${s.instrument || '—'} | ${s.entry ? formatINR(s.entry) : '—'} | ${s.exitPrice ? formatINR(s.exitPrice) : '—'} | ${s.pnl != null ? formatINR(s.pnl) : '—'} | ${s.status || '—'} |`);
        }
      } else {
        lines.push('[No recent signals available]');
      }
    } catch (err) {
      lines.push('[DATA UNAVAILABLE]');
    }

    return lines.join('\n');
  }

  /**
   * Compute pre-calculated values: PCR (OI and volume), max pain, ATM IV percentile.
   * @param {Array} strikes - Options chain strikes
   * @param {Object} marketData - Market data with index prices
   * @returns {{ pcrOI: number|null, pcrVolume: number|null, maxPain: number|string, atmIVPercentile: number|null }}
   */
  _computePreValues(strikes, marketData) {
    let totalPeOI = 0;
    let totalCeOI = 0;
    let totalPeVol = 0;
    let totalCeVol = 0;

    for (const s of strikes) {
      totalPeOI += s.peOI || 0;
      totalCeOI += s.ceOI || 0;
      totalPeVol += s.peVolume || 0;
      totalCeVol += s.ceVolume || 0;
    }

    const pcrOI = totalCeOI > 0 ? totalPeOI / totalCeOI : null;
    const pcrVolume = totalCeVol > 0 ? totalPeVol / totalCeVol : null;

    // Max Pain: strike where total option buyers' loss is maximum
    const maxPain = this._computeMaxPain(strikes);

    // ATM IV Percentile: IV of the ATM strike relative to all strikes
    let atmIVPercentile = null;
    if (marketData && marketData['NIFTY 50']?.price) {
      const spot = marketData['NIFTY 50'].price;
      // Find ATM strike (closest to spot)
      let atmStrike = strikes[0];
      let minDiff = Infinity;
      for (const s of strikes) {
        const diff = Math.abs(s.strike - spot);
        if (diff < minDiff) {
          minDiff = diff;
          atmStrike = s;
        }
      }

      const atmIV = (atmStrike.ceIV + atmStrike.peIV) / 2;
      if (atmIV > 0) {
        // Percentile: what % of strikes have IV below ATM IV
        const allIVs = strikes
          .map(s => ((s.ceIV || 0) + (s.peIV || 0)) / 2)
          .filter(iv => iv > 0);
        const below = allIVs.filter(iv => iv < atmIV).length;
        atmIVPercentile = allIVs.length > 0 ? (below / allIVs.length) * 100 : null;
      }
    }

    return { pcrOI, pcrVolume, maxPain, atmIVPercentile };
  }

  /**
   * Compute max pain strike.
   * Max pain = strike where total loss for option buyers is maximum.
   */
  _computeMaxPain(strikes) {
    if (!strikes || strikes.length === 0) return '[DATA UNAVAILABLE]';

    let maxPainStrike = strikes[0].strike;
    let maxPainValue = 0;

    for (const candidate of strikes) {
      let totalLoss = 0;
      for (const s of strikes) {
        // CE buyers lose if strike < candidate
        if (s.strike < candidate.strike) {
          totalLoss += (s.ceOI || 0) * (candidate.strike - s.strike);
        }
        // PE buyers lose if strike > candidate
        if (s.strike > candidate.strike) {
          totalLoss += (s.peOI || 0) * (s.strike - candidate.strike);
        }
      }
      if (totalLoss > maxPainValue) {
        maxPainValue = totalLoss;
        maxPainStrike = candidate.strike;
      }
    }

    return maxPainStrike;
  }

  /**
   * Compute support and resistance levels from candle data.
   */
  _computeSupportResistance(candles) {
    if (!candles || candles.length < 20) {
      return { support: [], resistance: [] };
    }

    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const currentPrice = candles[candles.length - 1].close;

    // Simple pivot-based S/R: recent swing highs and lows
    const resistance = [];
    const support = [];

    for (let i = 2; i < candles.length - 2; i++) {
      // Swing high
      if (highs[i] > highs[i - 1] && highs[i] > highs[i - 2] &&
          highs[i] > highs[i + 1] && highs[i] > highs[i + 2]) {
        if (highs[i] > currentPrice) {
          resistance.push(highs[i]);
        }
      }
      // Swing low
      if (lows[i] < lows[i - 1] && lows[i] < lows[i - 2] &&
          lows[i] < lows[i + 1] && lows[i] < lows[i + 2]) {
        if (lows[i] < currentPrice) {
          support.push(lows[i]);
        }
      }
    }

    // Sort and take top 3
    resistance.sort((a, b) => a - b);
    support.sort((a, b) => b - a);

    return {
      resistance: resistance.slice(0, 3),
      support: support.slice(0, 3),
    };
  }

  /**
   * Get performance weight for an agent (safe, returns 1.0 on failure).
   */
  _getAgentWeight(agentId) {
    try {
      const metrics = this._agentMetricsRepo?.getMetrics?.(agentId, 'all');
      return metrics?.performanceWeight ?? 1.0;
    } catch {
      return 1.0;
    }
  }
}

export { DataInjectionService, AGENT_ROLES, formatINR, formatPct, formatNum, WEB_DATA_CACHE_TTL_MS };
export default DataInjectionService;
