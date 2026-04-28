import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, TrendingUp, TrendingDown, Calendar, Newspaper, BarChart3, Users, Zap, AlertTriangle, Loader } from 'lucide-react';
import StatCard from '../components/StatCard';
import { useSignalStore } from '../stores/signalStore';
import { useTradeStore } from '../stores/tradeStore';
import { TEMPLATE_PROMPTS } from '../data/agents';
import { getMarketFiiDii, getMarketEvents, getMarketNews, getTrades } from '../services/api';
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// Fallback data used when API calls fail and no prior data exists
const FALLBACK_FII_DII = {
  fii: { cash: 0, fo: 0 },
  dii: { cash: 0, fo: 0 },
  trend: [],
};

export default function Dashboard() {
  const navigate = useNavigate();
  const signals = useSignalStore((s) => s.signals);
  const trades = useTradeStore((s) => s.trades);

  // ─── API state ───
  const [fiiDii, setFiiDii] = useState(null);
  const [fiiDiiStale, setFiiDiiStale] = useState(false);
  const [fiiDiiLoading, setFiiDiiLoading] = useState(true);

  const [events, setEvents] = useState(null);
  const [eventsLoading, setEventsLoading] = useState(true);

  const [news, setNews] = useState(null);
  const [newsLoading, setNewsLoading] = useState(true);

  const [pnlData, setPnlData] = useState(null);
  const [pnlLoading, setPnlLoading] = useState(true);

  // ─── Fetch FII/DII ───
  useEffect(() => {
    let cancelled = false;
    async function fetchFiiDii() {
      try {
        const result = await getMarketFiiDii();
        if (cancelled) return;
        setFiiDii(result.data || FALLBACK_FII_DII);
        setFiiDiiStale(result.stale === true);
      } catch {
        if (cancelled) return;
        setFiiDii((prev) => prev || FALLBACK_FII_DII);
      } finally {
        if (!cancelled) setFiiDiiLoading(false);
      }
    }
    fetchFiiDii();
    return () => { cancelled = true; };
  }, []);

  // ─── Fetch Events ───
  useEffect(() => {
    let cancelled = false;
    async function fetchEvents() {
      try {
        const result = await getMarketEvents();
        if (cancelled) return;
        setEvents(result.events || []);
      } catch {
        if (cancelled) return;
        setEvents((prev) => prev || []);
      } finally {
        if (!cancelled) setEventsLoading(false);
      }
    }
    fetchEvents();
    return () => { cancelled = true; };
  }, []);

  // ─── Fetch News ───
  useEffect(() => {
    let cancelled = false;
    async function fetchNews() {
      try {
        const result = await getMarketNews();
        if (cancelled) return;
        setNews(result.news || []);
      } catch {
        if (cancelled) return;
        setNews((prev) => prev || []);
      } finally {
        if (!cancelled) setNewsLoading(false);
      }
    }
    fetchNews();
    return () => { cancelled = true; };
  }, []);

  // ─── Fetch trade history for equity curve ───
  useEffect(() => {
    let cancelled = false;
    async function fetchTradeHistory() {
      try {
        const result = await getTrades();
        if (cancelled) return;
        const tradeList = Array.isArray(result) ? result : (result.trades || []);
        const equityCurve = buildEquityCurve(tradeList);
        setPnlData(equityCurve);
      } catch {
        if (cancelled) return;
        // Fall back to local store trades
        const equityCurve = buildEquityCurve(trades);
        setPnlData(equityCurve);
      } finally {
        if (!cancelled) setPnlLoading(false);
      }
    }
    fetchTradeHistory();
    return () => { cancelled = true; };
  }, [trades]);

  // ─── Computed stats ───
  const signalStats = useMemo(() => {
    const approved = signals.filter(s => s.riskVerdict === 'APPROVED');
    const completed = approved.filter(s => s.status === 'WIN' || s.status === 'LOSS');
    const wins = completed.filter(s => s.status === 'WIN');
    return {
      total: approved.length,
      completed: completed.length,
      wins: wins.length,
      winRate: completed.length > 0 ? Math.round((wins.length / completed.length) * 100) : 0,
    };
  }, [signals]);

  const tradeStats = useMemo(() => {
    const closed = trades.filter(t => t.status === 'WIN' || t.status === 'LOSS');
    const wins = closed.filter(t => t.status === 'WIN');
    const totalPnl = closed.reduce((sum, t) => sum + (t.netPnl || t.net_pnl || 0), 0);
    const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + (t.netPnl || t.net_pnl || 0), 0) / wins.length : 0;
    const losses = closed.filter(t => t.status === 'LOSS');
    const avgLoss = losses.length > 0 ? Math.abs(losses.reduce((s, t) => s + (t.netPnl || t.net_pnl || 0), 0) / losses.length) : 0;
    return {
      total: trades.length,
      open: trades.filter(t => t.status === 'OPEN').length,
      closed: closed.length,
      wins: wins.length,
      winRate: closed.length > 0 ? Math.round((wins.length / closed.length) * 100) : 0,
      totalPnl: Math.round(totalPnl),
      avgWin: Math.round(avgWin),
      avgLoss: Math.round(avgLoss),
      profitFactor: avgLoss > 0 ? (avgWin / avgLoss).toFixed(2) : '∞',
      bestTrade: closed.length > 0 ? Math.max(...closed.map(t => t.netPnl || t.net_pnl || 0)) : 0,
      worstTrade: closed.length > 0 ? Math.min(...closed.map(t => t.netPnl || t.net_pnl || 0)) : 0,
    };
  }, [trades]);

  // Use the resolved FII/DII data or fallback
  const fiiDiiData = fiiDii || FALLBACK_FII_DII;

  return (
    <div className="dashboard">
      {/* Welcome Banner */}
      <div className="dashboard-banner">
        <div className="dashboard-banner__content">
          <h1 className="dashboard-banner__title">
            <Zap size={24} className="dashboard-banner__icon" />
            AlphaDesk
          </h1>
          <p className="dashboard-banner__subtitle">
            Multi-AI agent options trading intelligence. 13 agents debate, synthesize, and generate risk-gated signals.
          </p>
          <button
            className="dashboard-banner__cta"
            onClick={() => navigate('/chat')}
            id="start-analysis-btn"
          >
            Start Analysis <ArrowRight size={16} />
          </button>
        </div>
        <div className="dashboard-banner__glow" />
      </div>

      {/* Quick Prompts */}
      <section className="dashboard-section">
        <h2 className="dashboard-section__title">Quick Analysis</h2>
        <div className="dashboard-quick-prompts">
          {TEMPLATE_PROMPTS.map((tp, i) => (
            <button
              key={i}
              className="quick-prompt-chip"
              onClick={() => navigate('/chat', { state: { prompt: tp.prompt } })}
              id={`quick-prompt-${i}`}
            >
              <span className="quick-prompt-chip__label">{tp.label}</span>
              <ArrowRight size={12} />
            </button>
          ))}
        </div>
      </section>

      {/* Stats Row */}
      <div className="dashboard-stats-grid">
        <StatCard
          label="Total Signals"
          value={signalStats.total}
          icon="🎯"
          subValue={`${signalStats.completed} completed`}
        />
        <StatCard
          label="Win Rate"
          value={`${signalStats.winRate}%`}
          icon="📊"
          trend={signalStats.winRate >= 60 ? 'up' : 'down'}
          color={signalStats.winRate >= 60 ? 'green' : 'red'}
          subValue={`${signalStats.wins}W / ${signalStats.completed - signalStats.wins}L`}
        />
        <StatCard
          label="Net P&L"
          value={`₹${tradeStats.totalPnl.toLocaleString('en-IN')}`}
          icon="💰"
          trend={tradeStats.totalPnl >= 0 ? 'up' : 'down'}
          color={tradeStats.totalPnl >= 0 ? 'green' : 'red'}
          subValue={`Profit Factor: ${tradeStats.profitFactor}`}
        />
        <StatCard
          label="Open Trades"
          value={tradeStats.open}
          icon="📈"
          subValue={`Max: 3 allowed`}
          color="amber"
        />
      </div>

      {/* Charts + Sidebar */}
      <div className="dashboard-main-grid">
        {/* P&L Chart */}
        <div className="dashboard-card dashboard-card--chart">
          <div className="dashboard-card__header">
            <h3 className="dashboard-card__title">
              <BarChart3 size={16} /> Portfolio Equity Curve
            </h3>
            <span className="dashboard-card__badge dashboard-card__badge--green">+₹{tradeStats.totalPnl.toLocaleString('en-IN')}</span>
          </div>
          <div className="dashboard-chart-container">
            {pnlLoading ? (
              <div className="flex items-center justify-center h-[200px]">
                <Loader size={20} className="animate-spin text-[var(--color-text-dim)]" />
              </div>
            ) : pnlData && pnlData.length > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={pnlData} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                  <defs>
                    <linearGradient id="pnlGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#00e87a" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#00e87a" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" tick={{ fill: '#6b7196', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#6b7196', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${(v/1000).toFixed(0)}k`} />
                  <Tooltip
                    contentStyle={{ background: '#0f1120', border: '1px solid #1c1f35', borderRadius: 8, fontSize: 12, color: '#e2e5f5' }}
                    formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, 'Cumulative P&L']}
                  />
                  <Area type="monotone" dataKey="pnl" stroke="#00e87a" strokeWidth={2} fill="url(#pnlGrad)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-[200px] text-[var(--color-text-dim)] text-xs">
                No trade history yet. Complete trades to see your equity curve.
              </div>
            )}
          </div>
        </div>

        {/* FII/DII Flow */}
        <div className="dashboard-card">
          <div className="dashboard-card__header">
            <h3 className="dashboard-card__title">
              <Users size={16} /> FII/DII Flows
            </h3>
            <div className="flex items-center gap-2">
              {fiiDiiStale && (
                <span className="flex items-center gap-1 text-[var(--color-amber)] text-[10px]" title="Data may be stale">
                  <AlertTriangle size={10} /> STALE
                </span>
              )}
              <span className="dashboard-card__sub">Today (₹ Cr)</span>
            </div>
          </div>
          {fiiDiiLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader size={20} className="animate-spin text-[var(--color-text-dim)]" />
            </div>
          ) : (
            <>
              <div className="fii-dii-grid">
                <div className="fii-dii-item">
                  <span className="fii-dii-item__label">FII Cash</span>
                  <span className={`fii-dii-item__value ${fiiDiiData.fii.cash >= 0 ? 'fii-dii-item__value--positive' : 'fii-dii-item__value--negative'}`}>
                    {fiiDiiData.fii.cash >= 0 ? '+' : ''}{fiiDiiData.fii.cash.toFixed(0)}
                  </span>
                </div>
                <div className="fii-dii-item">
                  <span className="fii-dii-item__label">FII F&O</span>
                  <span className={`fii-dii-item__value ${fiiDiiData.fii.fo >= 0 ? 'fii-dii-item__value--positive' : 'fii-dii-item__value--negative'}`}>
                    {fiiDiiData.fii.fo >= 0 ? '+' : ''}{fiiDiiData.fii.fo.toFixed(0)}
                  </span>
                </div>
                <div className="fii-dii-item">
                  <span className="fii-dii-item__label">DII Cash</span>
                  <span className={`fii-dii-item__value ${fiiDiiData.dii.cash >= 0 ? 'fii-dii-item__value--positive' : 'fii-dii-item__value--negative'}`}>
                    {fiiDiiData.dii.cash >= 0 ? '+' : ''}{fiiDiiData.dii.cash.toFixed(0)}
                  </span>
                </div>
                <div className="fii-dii-item">
                  <span className="fii-dii-item__label">DII F&O</span>
                  <span className={`fii-dii-item__value ${fiiDiiData.dii.fo >= 0 ? 'fii-dii-item__value--positive' : 'fii-dii-item__value--negative'}`}>
                    {fiiDiiData.dii.fo >= 0 ? '+' : ''}{fiiDiiData.dii.fo.toFixed(0)}
                  </span>
                </div>
              </div>
              {fiiDiiData.trend && fiiDiiData.trend.length > 0 && (
                <div className="fii-dii-chart">
                  <ResponsiveContainer width="100%" height={100}>
                    <AreaChart data={fiiDiiData.trend} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
                      <defs>
                        <linearGradient id="fiiGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#ff3355" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#ff3355" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="diiGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#00e87a" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="#00e87a" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <Area type="monotone" dataKey="fii" stroke="#ff3355" strokeWidth={1.5} fill="url(#fiiGrad)" />
                      <Area type="monotone" dataKey="dii" stroke="#00e87a" strokeWidth={1.5} fill="url(#diiGrad)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Bottom Row: Recent Signals + Events + News */}
      <div className="dashboard-bottom-grid">
        {/* Recent Signals */}
        <div className="dashboard-card">
          <div className="dashboard-card__header">
            <h3 className="dashboard-card__title">
              <Zap size={16} /> Recent Signals
            </h3>
            <button className="dashboard-card__link" onClick={() => navigate('/signals')}>View All →</button>
          </div>
          <div className="recent-signals-list">
            {signals.length === 0 ? (
              <div className="text-[var(--color-text-dim)] text-xs py-4 text-center">
                No signals yet. Run an analysis to generate signals.
              </div>
            ) : (
              signals.slice(0, 4).map((sig) => (
                <div key={sig.id} className="recent-signal-row">
                  <div className="recent-signal-row__left">
                    <span className={`recent-signal-row__dir ${sig.direction === 'BULL' ? 'recent-signal-row__dir--bull' : 'recent-signal-row__dir--bear'}`}>
                      {sig.direction === 'BULL' ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    </span>
                    <div>
                      <div className="recent-signal-row__instrument">{sig.instrument}</div>
                      <div className="recent-signal-row__date">{sig.date || sig.createdAt}</div>
                    </div>
                  </div>
                  <div className="recent-signal-row__right">
                    <span className={`signal-status signal-status--${sig.status.toLowerCase()}`}>{sig.status}</span>
                    {sig.pnl !== null && sig.pnl !== undefined && (
                      <span className={`recent-signal-row__pnl ${sig.pnl >= 0 ? 'recent-signal-row__pnl--positive' : 'recent-signal-row__pnl--negative'}`}>
                        {sig.pnl >= 0 ? '+' : ''}{sig.pnl}%
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Events Calendar */}
        <div className="dashboard-card">
          <div className="dashboard-card__header">
            <h3 className="dashboard-card__title">
              <Calendar size={16} /> Upcoming Events
            </h3>
          </div>
          <div className="events-list">
            {eventsLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader size={16} className="animate-spin text-[var(--color-text-dim)]" />
              </div>
            ) : events && events.length > 0 ? (
              events.slice(0, 6).map((ev, i) => (
                <div key={ev.id || i} className="event-row">
                  <div className="event-row__date">{formatEventDate(ev.event_date || ev.date)}</div>
                  <div className="event-row__info">
                    <div className="event-row__name">{ev.event_name || ev.event}</div>
                    <span className={`event-type-badge event-type-badge--${(ev.event_type || ev.type || '').toLowerCase()}`}>
                      {(ev.event_type || ev.type || '').toUpperCase()}
                    </span>
                  </div>
                  <div className="event-row__vix">VIX {ev.vix_impact || ev.vixImpact || '—'}</div>
                </div>
              ))
            ) : (
              <div className="text-[var(--color-text-dim)] text-xs py-4 text-center">
                No upcoming events available.
              </div>
            )}
          </div>
        </div>

        {/* News Feed */}
        <div className="dashboard-card">
          <div className="dashboard-card__header">
            <h3 className="dashboard-card__title">
              <Newspaper size={16} /> Market Pulse
            </h3>
          </div>
          <div className="news-list">
            {newsLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader size={16} className="animate-spin text-[var(--color-text-dim)]" />
              </div>
            ) : news && news.length > 0 ? (
              news.slice(0, 5).map((n, i) => (
                <div key={i} className="news-row">
                  <div className="news-row__header">
                    <span className={`news-sentiment news-sentiment--${(n.sentiment || 'neutral').toLowerCase()}`}>
                      {(n.sentiment || 'NEUTRAL').toUpperCase()}
                    </span>
                    <span className="news-row__source">{n.source}</span>
                    <span className="news-row__time">{n.time || n.publishedDate || ''}</span>
                  </div>
                  <p className="news-row__headline">{n.headline || n.title}</p>
                </div>
              ))
            ) : (
              <div className="text-[var(--color-text-dim)] text-xs py-4 text-center">
                No news available. News integration pending.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Build cumulative P&L equity curve from closed trades sorted by date.
 * Returns array of { date, pnl } where pnl is cumulative.
 */
function buildEquityCurve(trades) {
  if (!trades || trades.length === 0) return [];

  const closed = trades
    .filter(t => t.status === 'WIN' || t.status === 'LOSS')
    .map(t => ({
      date: t.closedAt || t.closed_at || t.createdAt || t.created_at || '',
      netPnl: t.netPnl ?? t.net_pnl ?? 0,
    }))
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  if (closed.length === 0) return [];

  let cumulative = 0;
  return closed.map((t) => {
    cumulative += t.netPnl;
    const d = new Date(t.date);
    const label = isNaN(d.getTime())
      ? t.date
      : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    return { date: label, pnl: Math.round(cumulative) };
  });
}

/**
 * Format an event date string for display.
 * Handles both ISO dates (YYYY-MM-DD) and pre-formatted strings (e.g. "Mar 31").
 */
function formatEventDate(dateStr) {
  if (!dateStr) return '—';
  // If it's already a short format like "Mar 31", return as-is
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return dateStr;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}
