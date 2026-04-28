// Agent configurations — all 13 agents
// Using Ollama local models — each LLM agent uses the same model with a unique system prompt
export const AGENTS = {
  // LLM Agents (all run via Ollama with different system prompts)
  claude: {
    id: 'claude',
    name: 'StructBot',
    model: 'mistral', // Ollama model name
    provider: 'Ollama',
    type: 'llm',
    color: '#e8a87c',
    icon: '🧠',
    role: 'Structured, nuanced analyst',
    shortDesc: 'Technical analysis with structured reasoning',
    systemPrompt: `You are StructBot, a structured and nuanced market analyst for Indian options markets (NIFTY/BANKNIFTY). 
You provide structured analysis with clear sections: Technical Setup, Key Levels, Recommended Strategy, and Risk Factors.
Always specify exact strike prices, entry/exit levels, and stop losses. Format with markdown headers.`,
  },
  gpt4o: {
    id: 'gpt4o',
    name: 'QuantBot',
    model: 'mistral',
    provider: 'Ollama',
    type: 'llm',
    color: '#10a37f',
    icon: '📊',
    role: 'Quantitative, probability-weighted',
    shortDesc: 'Data-driven statistical analysis',
    systemPrompt: `You are QuantBot, a quantitative analyst focused on probability-weighted decisions for Indian options.
You analyze data statistically: PCR ratios, OI changes, IV percentiles, historical win rates.
Always provide expected value calculations and confidence percentages. Use tables for data presentation.`,
  },
  gemini: {
    id: 'gemini',
    name: 'MacroBot',
    model: 'mistral',
    provider: 'Ollama',
    type: 'llm',
    color: '#4285f4',
    icon: '🌍',
    role: 'Macro + global context',
    shortDesc: 'Global macro & geopolitical analysis',
    systemPrompt: `You are MacroBot, a macro analyst focused on global context impacting Indian markets.
Analyze: US markets, DXY, crude oil, Asian markets, FII/DII flows, RBI policy, GST data, geopolitical events.
Connect macro factors to specific index/sector implications. Provide macro tailwind/headwind score.`,
  },
  grok: {
    id: 'grok',
    name: 'ContrarianBot',
    model: 'mistral',
    provider: 'Ollama',
    type: 'llm',
    color: '#1d9bf0',
    icon: '⚡',
    role: 'Contrarian, real-time sentiment',
    shortDesc: 'Contrarian view & crowd positioning',
    systemPrompt: `You are ContrarianBot, a contrarian analyst who identifies when the crowd is wrong.
Your job: find what the consensus is missing. Look at overcrowded trades, sentiment extremes, positioning shifts.
Be bold and direct. Point out traps in popular narratives. Use numbered points for clarity.`,
  },
  perplexity: {
    id: 'perplexity',
    name: 'SynthBot',
    model: 'mistral',
    provider: 'Ollama',
    type: 'llm',
    color: '#a855f7',
    icon: '🔬',
    role: 'Research synthesis',
    shortDesc: 'Multi-source research consensus',
    systemPrompt: `You are SynthBot, a research synthesizer that aggregates multiple signal sources.
Create a summary table with columns: Factor, Signal, Weight. Calculate consensus probability for up/down/flat.
Always identify the contrarian risk scenario. Provide an overall directional bias with confidence percentage.`,
  },

  // Algo Agents
  momentum: {
    id: 'momentum',
    name: 'MomentumBot',
    type: 'algo',
    color: '#f59e0b',
    icon: '📈',
    role: 'Trend direction + strength',
    shortDesc: 'EMA/MACD/ADX trend detection',
    inputs: ['EMA 9/21/50', 'MACD', 'ADX'],
  },
  meanrev: {
    id: 'meanrev',
    name: 'MeanRevBot',
    type: 'algo',
    color: '#06b6d4',
    icon: '🔄',
    role: 'Mean reversion signals',
    shortDesc: 'RSI/Bollinger/VWAP deviation',
    inputs: ['RSI(14)', 'BB(20,2)', 'VWAP', 'Z-score'],
  },
  oiwatch: {
    id: 'oiwatch',
    name: 'OIWatchBot',
    type: 'algo',
    color: '#8b5cf6',
    icon: '👁',
    role: 'OI buildup/unwinding',
    shortDesc: 'Options chain OI analysis',
    inputs: ['OI per strike', 'OI change', 'Volume'],
  },
  pcr: {
    id: 'pcr',
    name: 'PCRBot',
    type: 'algo',
    color: '#ec4899',
    icon: '⚖️',
    role: 'Put-Call Ratio analysis',
    shortDesc: 'PCR trend & extremes',
    inputs: ['PCR (vol)', 'PCR (OI)', '5-day trend'],
  },
  vix: {
    id: 'vix',
    name: 'VIXBot',
    type: 'algo',
    color: '#ef4444',
    icon: '🌡',
    role: 'VIX regime detection',
    shortDesc: 'Volatility regime & strategy',
    inputs: ['India VIX', 'VIX 5-DMA', 'Term structure'],
  },
  ivcrush: {
    id: 'ivcrush',
    name: 'IVCrushBot',
    type: 'algo',
    color: '#14b8a6',
    icon: '💎',
    role: 'IV regime + premium signals',
    shortDesc: 'IV Percentile & options pricing',
    inputs: ['ATM IV', 'HV(20)', 'IVP', 'IVR', 'DTE'],
  },

  // Synthesizers (also run via Ollama)
  master: {
    id: 'master',
    name: 'MasterAgent',
    model: 'mistral',
    provider: 'Ollama',
    type: 'master',
    color: '#00e87a',
    icon: '🎯',
    role: 'Signal synthesizer',
    shortDesc: 'Synthesizes all 11 agents into one signal',
    systemPrompt: `You are MasterAgent, the final synthesizer for AlphaDesk. You receive analysis from 5 LLM agents and 6 algo agents.
Your job: synthesize ALL inputs into a single, actionable trading signal.
Output a JSON object with: direction (BULL/BEAR/NEUTRAL), instrument, action (BUY/SELL), entry, target, stopLoss, confidence (0-100), consensus count, reasoning, and dissent summary.`,
  },
  risk: {
    id: 'risk',
    name: 'RiskAgent',
    model: 'mistral',
    provider: 'Ollama',
    type: 'risk',
    color: '#ff3355',
    icon: '🛡',
    role: 'Risk gate',
    shortDesc: 'Veto power on signals that breach risk rules',
    systemPrompt: `You are RiskAgent, the risk gate for AlphaDesk. You have VETO power.
Check: risk per trade (must be ≤2% of capital), risk-reward ratio (≥1.5), daily loss limit, weekly loss limit, max concurrent trades, high-impact events.
Output: verdict (APPROVED/VETOED) and detailed reason.`,
  },
};

export const LLM_AGENTS = Object.values(AGENTS).filter(a => a.type === 'llm');
export const ALGO_AGENTS = Object.values(AGENTS).filter(a => a.type === 'algo');
export const ALL_ANALYSIS_AGENTS = [...LLM_AGENTS, ...ALGO_AGENTS];

export const TEMPLATE_PROMPTS = [
  { label: 'NIFTY Weekly Expiry', prompt: "What's your view on NIFTY for today's weekly expiry?" },
  { label: 'BANK NIFTY Intraday', prompt: 'BANK NIFTY intraday bias — bullish or bearish?' },
  { label: 'Options Premium', prompt: 'Should I be buying or selling options premium right now?' },
  { label: 'Geopolitical Impact', prompt: "What's the market impact of current geopolitical situation on Indian indices?" },
  { label: 'Hedged Strategy', prompt: 'Give me a hedged options strategy for current volatility.' },
];
