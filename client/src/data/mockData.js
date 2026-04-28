// Mock analysis data for group chat demo
export const MOCK_MARKET_DATA = {
  nifty: { price: 23150.40, change: +0.72, prevClose: 22984.75 },
  banknifty: { price: 48520.15, change: -0.34, prevClose: 48685.90 },
  sensex: { price: 76230.50, change: +0.65, prevClose: 75737.22 },
  vix: { price: 14.82, change: -3.21, prevClose: 15.31 },
  crude: { price: 5840, change: +1.15, prevClose: 5773.65 },
  usdinr: { price: 85.72, change: +0.08, prevClose: 85.65 },
};

export const MOCK_FII_DII = {
  fii: { cash: -1245.80, fo: 3421.50 },
  dii: { cash: 2103.40, fo: -890.20 },
  trend: [
    { day: 'Mon', fii: -890, dii: 1200 },
    { day: 'Tue', fii: -1500, dii: 1800 },
    { day: 'Wed', fii: 500, dii: -200 },
    { day: 'Thu', fii: -1245, dii: 2103 },
    { day: 'Fri', fii: 0, dii: 0 },
  ],
};

export const MOCK_ALGO_SIGNALS = {
  momentum: { bias: 'BULL', strength: 'moderate', confidence: 72, reason: 'EMA 9 > EMA 21 > EMA 50. MACD histogram turning positive. ADX at 28 showing strengthening trend. Price reclaimed VWAP on 15-min chart.' },
  meanrev: { bias: 'NEUTRAL', strength: 'weak', confidence: 45, reason: 'RSI at 52 — neither overbought nor oversold. Price within Bollinger Bands. VWAP deviation only 0.3%. Z-score 0.2 — no mean reversion setup currently.' },
  oiwatch: { bias: 'BULL', strength: 'strong', confidence: 81, reason: 'Heavy PE writing at 23000 strike (OI up 180% vs avg). CE unwinding at 23200. Max Pain at 23100. Institutional positioning suggests support at 23000.' },
  pcr: { bias: 'BULL', strength: 'moderate', confidence: 68, reason: 'PCR (OI) at 1.18 — moderately bullish. Up from 0.95 two sessions ago. Rising PCR trend indicates put writing acceleration, typically bullish.' },
  vix: { bias: 'NEUTRAL', strength: 'moderate', confidence: 55, reason: 'India VIX at 14.82 — NORMAL regime. Below 5-DMA of 15.4. Low VIX favors premium sellers but no extreme signal. Strategy: slightly favor selling premium.' },
  ivcrush: { bias: 'BULL', strength: 'moderate', confidence: 65, reason: 'ATM IV at 13.2%, IVP at 42 — below average. HV(20) at 11.8%. IV slightly elevated vs HV suggesting minor premium. No major event ahead. Mild edge in buying options at current premiums.' },
};

export const MOCK_LLM_RESPONSES = {
  claude: {
    bias: 'BULL',
    content: `**Technical Setup**
NIFTY is trading at 23,150 on the weekly expiry day, holding above the critical 23,000 support zone. The 15-min chart shows a series of higher lows since yesterday's session, with price reclaiming the 9-EMA on the hourly timeframe.

**Key Levels**
- Support: 23,000 (strong PE writing wall) → 22,920 (yesterday's low)
- Resistance: 23,200 (immediate) → 23,280 (gap fill from last week)

**Recommended Strategy**
Buy NIFTY 23100 CE at current premium (~₹120). Target ₹180 (+50%), Stop Loss ₹85 (-30%). The risk-reward is favorable given the OI support structure at 23,000.

**Risk Factors**
- Weekly expiry theta decay accelerates post 1:30 PM
- Global cues mixed — US futures flat, DXY at 104.2

**Bias: BULL** — Weight towards long CE positions with tight stops.`,
  },
  gpt4o: {
    bias: 'BULL',
    content: `**Data Observed**
- PCR (OI): 1.18 → bullish reading, up from 0.95 (2 sessions ago)
- Max Pain: 23,100 — CMP within 50 points
- OI Change: Significant PE writing at 23,000 (+4.2L contracts)  
- IV Percentile: 42nd — below average implied vol
- Historical win rate on expiry days with PCR >1.1: 62.4%

**Statistical Interpretation**
The combination of rising PCR + heavy PE writing at 23,000 has historically preceded 0.3-0.5% upside moves on weekly expiry in 64% of instances (n=47, last 12 months). Current setup has 3 of 4 confirming signals.

**Trade Setup**
Buy NIFTY 23100 CE | Entry: ₹120 | Target: ₹175 | SL: ₹80
Expected value: +₹18 per lot (probability-weighted)

**Confidence: 68%** — above threshold but not high conviction. Position sizing at 0.75x normal.`,
  },
  gemini: {
    bias: 'BULL',
    content: `**Global Context**
- US markets closed marginally positive. S&P 500 +0.2%, Nasdaq +0.4%
- Dollar Index (DXY) at 104.2, slightly weak — positive for emerging markets
- Crude oil at $82.4 — stable, no supply shock risk
- Asian markets: Nikkei +0.5%, Hang Seng +0.3%

**India Macro Impact**
- FII turned net buyers in cash segment after 3 days of selling
- RBI policy status quo expected — no rate change catalyst
- March month-end flows: mutual fund deployment window creates buy-side pressure
- GST collection strong at ₹1.78L cr — macro underpinning intact

**Sector/Index Bias**
Banking stocks showing relative strength (BANK NIFTY outperforming). IT sector lagging on US recession fears but not dragging NIFTY.

**Macro Tailwind: MODERATE (+0.3 to +0.5% expected)**
Recommended: NIFTY CE bias with preference for BANK NIFTY for higher beta.`,
  },
  grok: {
    bias: 'BULL',
    content: `The crowd is short. Everyone's talking about "resistance at 23,200" on Twitter/X — which means it'll probably break.

Here's what the consensus is missing:
1. **FII positioning flipped** — net long on index futures for first time in 5 sessions. Nobody's talking about this.
2. **PCR surge from 0.95 → 1.18** in 2 days = aggressive put writing. Smart money is selling downside protection.
3. **VIX crushed 3%** today — fear is evaporating. When retail is scared and VIX drops, it's a buy signal.

The "23,200 resistance" narrative is a trap. Max pain is 23,100 and CMP is already there. Market makers want to pin here, not push down.

**Bias: BULL** — The contrarian play is long here. The consensus trade (short at resistance) is overcrowded.`,
  },
  perplexity: {
    bias: 'BULL',
    content: `**Research Synthesis — NIFTY Weekly Expiry**

Aggregating technical, quantitative, macro, and sentiment signals:

| Factor | Signal | Weight |
|--------|--------|--------|
| Technical (EMA/MACD) | Bullish | 25% |
| OI Structure | Bullish (PE writing) | 20% |
| PCR Trend | Bullish (1.18, rising) | 15% |
| Macro/Global | Mildly Bullish | 15% |
| VIX Regime | Neutral (14.8) | 10% |
| FII/DII Flow | Bullish (FII buying) | 15% |

**Consensus Probability:**
- 62% chance of upside (23,200–23,300 range)
- 25% chance of flat (23,050–23,200 consolidation)
- 13% chance of downside (<23,000 breakdown)

**Contrarian Risk:** If 23,000 PE support breaks on high volume, cascading stop-losses could push NIFTY to 22,900 quickly. This is low probability but high impact.

**Overall: BULL** with 62% directional confidence.`,
  },
};

export const MOCK_MASTER_SIGNAL = {
  direction: 'BULL',
  instrument: 'NIFTY 23100 CE 31-Mar',
  action: 'BUY',
  entry: 120,
  target: 180,
  targetPct: 50,
  stopLoss: 80,
  stopLossPct: 33,
  confidence: 74,
  consensus: 9,
  totalAgents: 11,
  explainability: {
    technical: 35,
    quantitative: 40,
    macro: 25,
  },
  reasoning: 'Strong PE writing wall at 23,000 with rising PCR from 0.95→1.18. EMA alignment bullish on 15-min. FII positioning flipped net long. 9 of 11 agents agree on bullish bias. Max pain at 23,100 aligns with CMP — upside from here more likely than downside.',
  dissent: 'MeanRevBot (NEUTRAL — no reversion setup detected), VIXBot (NEUTRAL — VIX regime normal, no extreme signal)',
};

export const MOCK_RISK_VERDICT = {
  verdict: 'APPROVED',
  reason: 'Trade meets all risk criteria. Risk per trade: 1.6% of capital (within 2% limit). Risk-reward ratio: 1:1.5 (meets minimum). No high-impact events in next 2 hours. Daily loss limit not breached. 1 of 3 max concurrent trades.',
};

// Mock P&L data for charts
export const MOCK_PNL_DATA = Array.from({ length: 30 }, (_, i) => {
  const date = new Date(2026, 2, i + 1);
  const base = 100000;
  const pnl = base + (Math.sin(i * 0.3) * 5000 + i * 800 + (Math.random() - 0.3) * 3000);
  const nifty = 22500 + i * 22 + Math.sin(i * 0.5) * 150;
  return {
    date: date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
    pnl: Math.round(pnl),
    nifty: Math.round(nifty),
  };
});

// Mock signals history
export const MOCK_SIGNALS = [
  { id: 'SIG-001', date: '31 Mar 10:15', instrument: 'NIFTY 23100 CE', direction: 'BULL', entry: 120, target: 180, sl: 80, confidence: 74, consensus: '9/11', status: 'ACTIVE', pnl: null, riskVerdict: 'APPROVED' },
  { id: 'SIG-002', date: '28 Mar 09:45', instrument: 'BANKNIFTY 48500 PE', direction: 'BEAR', entry: 210, target: 320, sl: 150, confidence: 68, consensus: '7/11', status: 'WIN', pnl: 52.4, riskVerdict: 'APPROVED' },
  { id: 'SIG-003', date: '27 Mar 11:30', instrument: 'NIFTY 23000 CE', direction: 'BULL', entry: 95, target: 145, sl: 65, confidence: 82, consensus: '10/11', status: 'WIN', pnl: 36.8, riskVerdict: 'APPROVED' },
  { id: 'SIG-004', date: '26 Mar 10:00', instrument: 'NIFTY 22900 PE', direction: 'BEAR', entry: 150, target: 230, sl: 110, confidence: 61, consensus: '6/11', status: 'LOSS', pnl: -26.7, riskVerdict: 'APPROVED' },
  { id: 'SIG-005', date: '25 Mar 14:00', instrument: 'BANKNIFTY 48200 CE', direction: 'BULL', entry: 180, target: 260, sl: 130, confidence: 55, consensus: '5/11', status: 'VETOED', pnl: null, riskVerdict: 'VETOED' },
  { id: 'SIG-006', date: '24 Mar 09:30', instrument: 'NIFTY 22800 CE', direction: 'BULL', entry: 140, target: 210, sl: 100, confidence: 78, consensus: '8/11', status: 'WIN', pnl: 42.9, riskVerdict: 'APPROVED' },
];

// Mock paper trades
export const MOCK_TRADES = [
  { id: 'TRD-001', date: '28 Mar', instrument: 'BANKNIFTY 48500 PE', lots: 1, lotSize: 15, entry: 210, exit: 320, grossPnl: 1650, charges: 48, netPnl: 1602, status: 'WIN', signalId: 'SIG-002' },
  { id: 'TRD-002', date: '27 Mar', instrument: 'NIFTY 23000 CE', lots: 2, lotSize: 25, entry: 95, exit: 130, grossPnl: 1750, charges: 52, netPnl: 1698, status: 'WIN', signalId: 'SIG-003' },
  { id: 'TRD-003', date: '26 Mar', instrument: 'NIFTY 22900 PE', lots: 1, lotSize: 25, entry: 150, exit: 110, grossPnl: -1000, charges: 38, netPnl: -1038, status: 'LOSS', signalId: 'SIG-004' },
  { id: 'TRD-004', date: '24 Mar', instrument: 'NIFTY 22800 CE', lots: 1, lotSize: 25, entry: 140, exit: 200, grossPnl: 1500, charges: 45, netPnl: 1455, status: 'WIN', signalId: 'SIG-006' },
];

export const MOCK_EVENTS = [
  { date: 'Mar 31', event: 'NIFTY Weekly Expiry', type: 'expiry', vixImpact: '+2.1%' },
  { date: 'Apr 3', event: 'BANK NIFTY Weekly Expiry', type: 'expiry', vixImpact: '+1.8%' },
  { date: 'Apr 5', event: 'RBI MPC Decision', type: 'rbi', vixImpact: '+4.5%' },
  { date: 'Apr 7', event: 'NIFTY Weekly Expiry', type: 'expiry', vixImpact: '+2.1%' },
  { date: 'Apr 10', event: 'US CPI Data', type: 'global', vixImpact: '+3.2%' },
];

export const MOCK_NEWS = [
  { source: 'ET Markets', headline: 'FIIs turn net buyers after 5-day selling streak', time: '15m ago', sentiment: 'BULL', impact: 'HIGH' },
  { source: 'Moneycontrol', headline: 'RBI likely to maintain status quo on rates in April policy', time: '32m ago', sentiment: 'NEUTRAL', impact: 'MEDIUM' },
  { source: 'LiveMint', headline: 'IT sector under pressure as US recession fears mount', time: '1h ago', sentiment: 'BEAR', impact: 'MEDIUM' },
  { source: 'Reuters', headline: 'Crude oil stable at $82 amid OPEC+ supply discipline', time: '2h ago', sentiment: 'NEUTRAL', impact: 'LOW' },
  { source: 'Business Std', headline: 'March GST collection at ₹1.78L crore — beats estimates', time: '3h ago', sentiment: 'BULL', impact: 'HIGH' },
];
