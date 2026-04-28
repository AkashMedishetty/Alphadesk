import { useState, useEffect, useMemo } from 'react';
import { Play, Clock, FlaskConical, ChevronDown, ChevronUp } from 'lucide-react';
import { runBacktest, getBacktests } from '../services/api';
import StatCard from '../components/StatCard';
import {
  AreaChart,
  Area,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';

const INDEX_OPTIONS = ['NIFTY', 'BANKNIFTY'];

const DEFAULT_PROMPT = `Analyze the current market conditions for {INDEX} options trading.
Consider technical indicators, options chain data, and market sentiment.
Provide a clear directional bias with entry, target, and stop-loss levels.`;

export default function BacktestPage() {
  // ─── Form State ───
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [index, setIndex] = useState('NIFTY');
  const [promptTemplate, setPromptTemplate] = useState(DEFAULT_PROMPT);

  // ─── Results State ───
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  // ─── Previous Backtests ───
  const [backtests, setBacktests] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(true);

  // Set default dates (last 30 days)
  useEffect(() => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 30);
    setStartDate(start.toISOString().slice(0, 10));
    setEndDate(end.toISOString().slice(0, 10));
  }, []);

  // Fetch previous backtests on mount
  useEffect(() => {
    fetchBacktests();
  }, []);

  const fetchBacktests = async () => {
    setLoadingHistory(true);
    try {
      const data = await getBacktests();
      setBacktests(data.backtests || []);
    } catch {
      // Non-critical — silently fail
    } finally {
      setLoadingHistory(false);
    }
  };

  // ─── Run Backtest ───
  const handleRunBacktest = async (e) => {
    e.preventDefault();
    if (!startDate || !endDate || !promptTemplate.trim()) return;

    setRunning(true);
    setError('');
    setResult(null);

    try {
      const data = await runBacktest({
        startDate,
        endDate,
        index,
        promptTemplate,
      });
      setResult(data);
      // Refresh history
      fetchBacktests();
    } catch (err) {
      setError(err.message || 'Backtest failed');
    } finally {
      setRunning(false);
    }
  };

  // ─── Load a previous backtest ───
  const handleLoadBacktest = (bt) => {
    const parsed = typeof bt.results === 'string' ? JSON.parse(bt.results) : bt.results;
    setResult({
      totalTrades: bt.total_trades ?? bt.totalTrades ?? parsed?.totalTrades ?? 0,
      winRate: bt.win_rate ?? bt.winRate ?? parsed?.winRate ?? 0,
      totalPnl: bt.total_pnl ?? bt.totalPnl ?? parsed?.totalPnl ?? 0,
      maxDrawdown: bt.max_drawdown ?? bt.maxDrawdown ?? parsed?.maxDrawdown ?? 0,
      sharpeRatio: bt.sharpe_ratio ?? bt.sharpeRatio ?? parsed?.sharpeRatio ?? 0,
      profitFactor: bt.profit_factor ?? bt.profitFactor ?? parsed?.profitFactor ?? 0,
      trades: parsed?.trades || [],
      equityCurve: parsed?.equityCurve || [],
    });
    setStartDate(bt.start_date || bt.startDate || '');
    setEndDate(bt.end_date || bt.endDate || '');
    setIndex(bt.index_name || bt.index || 'NIFTY');
    setPromptTemplate(bt.prompt_template || bt.promptTemplate || '');
    setError('');
  };

  // ─── Equity curve data ───
  const equityCurve = useMemo(() => {
    if (!result?.equityCurve?.length) return [];
    return result.equityCurve.map((pt, i) => ({
      idx: i + 1,
      date: pt.date || `Day ${i + 1}`,
      pnl: pt.cumulativePnl ?? pt.pnl ?? 0,
    }));
  }, [result]);

  return (
    <div className="page-container">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Backtesting</h1>
          <p className="page-subtitle">
            Replay historical data through the algo engine
          </p>
        </div>
      </div>

      {/* Input Form */}
      <form onSubmit={handleRunBacktest}>
        <div className="settings-card">
          <div className="settings-card__header">
            <FlaskConical size={18} />
            <h2 className="settings-card__title">Backtest Configuration</h2>
          </div>
          <p className="settings-card__desc">
            Select a date range, index, and prompt template to run a historical
            backtest.
          </p>

          <div className="settings-fields-grid">
            {/* Start Date */}
            <div className="settings-field">
              <label className="settings-label" htmlFor="bt-start-date">
                Start Date
              </label>
              <input
                id="bt-start-date"
                type="date"
                className="settings-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </div>

            {/* End Date */}
            <div className="settings-field">
              <label className="settings-label" htmlFor="bt-end-date">
                End Date
              </label>
              <input
                id="bt-end-date"
                type="date"
                className="settings-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>

            {/* Index */}
            <div className="settings-field">
              <label className="settings-label" htmlFor="bt-index">
                Index
              </label>
              <select
                id="bt-index"
                className="settings-select"
                value={index}
                onChange={(e) => setIndex(e.target.value)}
              >
                {INDEX_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Prompt Template */}
          <div className="settings-field">
            <label className="settings-label" htmlFor="bt-prompt">
              Prompt Template
            </label>
            <textarea
              id="bt-prompt"
              className="settings-input"
              style={{
                minHeight: 100,
                resize: 'vertical',
                fontFamily: 'var(--font-mono)',
                fontSize: '0.8rem',
                lineHeight: 1.6,
              }}
              value={promptTemplate}
              onChange={(e) => setPromptTemplate(e.target.value)}
              placeholder="Enter your analysis prompt template..."
              required
            />
            <span className="settings-hint">
              Use {'{INDEX}'} as a placeholder for the selected index name.
            </span>
          </div>

          {/* Run Button */}
          <button
            type="submit"
            className="settings-btn settings-btn--primary"
            disabled={running || !startDate || !endDate || !promptTemplate.trim()}
            id="run-backtest-btn"
            style={{ marginTop: '0.5rem' }}
          >
            {running ? (
              <>
                <Clock size={14} className="chatroom-typing__spinner" />
                Running Backtest…
              </>
            ) : (
              <>
                <Play size={14} />
                Run Backtest
              </>
            )}
          </button>

          {error && (
            <div className="settings-error" style={{ marginTop: '0.75rem' }}>
              {error}
            </div>
          )}
        </div>
      </form>

      {/* Results Section */}
      {result && (
        <>
          {/* Summary Stats */}
          <div className="dashboard-stats-grid">
            <StatCard
              label="Total Trades"
              value={result.totalTrades ?? 0}
              icon="📊"
              color="blue"
            />
            <StatCard
              label="Win Rate"
              value={`${((result.winRate ?? 0) * 100).toFixed(1)}%`}
              icon="🎯"
              trend={(result.winRate ?? 0) >= 0.5 ? 'up' : 'down'}
              color={(result.winRate ?? 0) >= 0.5 ? 'green' : 'red'}
            />
            <StatCard
              label="Total P&L"
              value={`₹${Math.round(result.totalPnl ?? 0).toLocaleString('en-IN')}`}
              icon="💰"
              trend={(result.totalPnl ?? 0) >= 0 ? 'up' : 'down'}
              color={(result.totalPnl ?? 0) >= 0 ? 'green' : 'red'}
            />
            <StatCard
              label="Max Drawdown"
              value={`₹${Math.round(result.maxDrawdown ?? 0).toLocaleString('en-IN')}`}
              icon="📉"
              color="red"
            />
          </div>

          <div
            className="dashboard-stats-grid"
            style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}
          >
            <StatCard
              label="Sharpe Ratio"
              value={(result.sharpeRatio ?? 0).toFixed(2)}
              icon="📐"
              color={(result.sharpeRatio ?? 0) >= 1 ? 'green' : 'amber'}
            />
            <StatCard
              label="Profit Factor"
              value={(result.profitFactor ?? 0).toFixed(2)}
              icon="⚖️"
              color={(result.profitFactor ?? 0) >= 1.5 ? 'green' : 'amber'}
            />
          </div>

          {/* Equity Curve Chart */}
          {equityCurve.length > 0 && (
            <div
              className="dashboard-card dashboard-card--chart"
              style={{ marginBottom: '0.5rem' }}
            >
              <div className="dashboard-card__header">
                <h3 className="dashboard-card__title">Equity Curve</h3>
                <span className="dashboard-card__sub">
                  {equityCurve.length} data points
                </span>
              </div>
              <div className="dashboard-chart-container">
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart
                    data={equityCurve}
                    margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
                  >
                    <defs>
                      <linearGradient
                        id="btEquityGrad"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="5%"
                          stopColor="#00e87a"
                          stopOpacity={0.3}
                        />
                        <stop
                          offset="95%"
                          stopColor="#00e87a"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#1c1f35"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: '#6b7196', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#6b7196', fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => `₹${v}`}
                    />
                    <Tooltip
                      contentStyle={{
                        background: '#0f1120',
                        border: '1px solid #1c1f35',
                        borderRadius: 8,
                        fontSize: 12,
                        color: '#e2e5f5',
                      }}
                      formatter={(value) => [
                        `₹${Number(value).toLocaleString('en-IN')}`,
                        'Cumulative P&L',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="pnl"
                      stroke="#00e87a"
                      strokeWidth={2}
                      fill="url(#btEquityGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Trade Results Table */}
          {result.trades?.length > 0 && (
            <div className="signal-table-wrapper">
              <table className="signal-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Date</th>
                    <th>Instrument</th>
                    <th>Direction</th>
                    <th>Entry</th>
                    <th>Exit</th>
                    <th>P&L</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trades.map((t, i) => (
                    <tr key={i} className="signal-table__row">
                      <td className="signal-table__id">{i + 1}</td>
                      <td className="signal-table__date">{t.date || '—'}</td>
                      <td className="signal-table__instrument">
                        {t.instrument || `${index} Options`}
                      </td>
                      <td>
                        <span
                          className={`signal-dir signal-dir--${(t.direction || '').toLowerCase()}`}
                        >
                          {t.direction || '—'}
                        </span>
                      </td>
                      <td className="signal-table__mono">
                        {t.entry != null ? `₹${t.entry}` : '—'}
                      </td>
                      <td className="signal-table__mono">
                        {t.exit != null ? `₹${t.exit}` : '—'}
                      </td>
                      <td
                        className={`signal-table__mono ${(t.pnl ?? 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}
                      >
                        {t.pnl != null
                          ? `${t.pnl >= 0 ? '+' : ''}₹${Math.round(t.pnl).toLocaleString('en-IN')}`
                          : '—'}
                      </td>
                      <td>
                        <span
                          className={`signal-status signal-status--${(t.result || t.status || '').toLowerCase()}`}
                        >
                          {t.result || t.status || '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Previous Backtests */}
      <div className="settings-card">
        <button
          type="button"
          className="settings-card__header"
          onClick={() => setHistoryExpanded(!historyExpanded)}
          style={{
            cursor: 'pointer',
            background: 'none',
            border: 'none',
            width: '100%',
            padding: 0,
            textAlign: 'left',
          }}
        >
          <Clock size={18} />
          <h2 className="settings-card__title" style={{ flex: 1 }}>
            Previous Backtests
          </h2>
          {historyExpanded ? (
            <ChevronUp size={16} style={{ color: 'var(--color-text-dim)' }} />
          ) : (
            <ChevronDown size={16} style={{ color: 'var(--color-text-dim)' }} />
          )}
        </button>

        {historyExpanded && (
          <>
            {loadingHistory ? (
              <p
                style={{
                  color: 'var(--color-text-dim)',
                  fontSize: '0.8rem',
                  marginTop: '0.75rem',
                }}
              >
                Loading…
              </p>
            ) : backtests.length === 0 ? (
              <p
                style={{
                  color: 'var(--color-text-muted)',
                  fontSize: '0.8rem',
                  marginTop: '0.75rem',
                }}
              >
                No previous backtests found. Run your first backtest above.
              </p>
            ) : (
              <div
                className="signal-table-wrapper"
                style={{ marginTop: '0.75rem' }}
              >
                <table className="signal-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Date</th>
                      <th>Index</th>
                      <th>Range</th>
                      <th>Trades</th>
                      <th>Win Rate</th>
                      <th>P&L</th>
                      <th>Sharpe</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backtests.map((bt) => (
                      <tr key={bt.id} className="signal-table__row">
                        <td className="signal-table__id">{bt.id}</td>
                        <td className="signal-table__date">
                          {bt.created_at
                            ? new Date(bt.created_at).toLocaleDateString(
                                'en-IN',
                                {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                },
                              )
                            : '—'}
                        </td>
                        <td className="signal-table__instrument">
                          {bt.index_name || bt.index || '—'}
                        </td>
                        <td className="signal-table__date">
                          {bt.start_date || bt.startDate || '?'} →{' '}
                          {bt.end_date || bt.endDate || '?'}
                        </td>
                        <td className="signal-table__mono">
                          {bt.total_trades ?? bt.totalTrades ?? '—'}
                        </td>
                        <td className="signal-table__mono">
                          {bt.win_rate != null || bt.winRate != null
                            ? `${((bt.win_rate ?? bt.winRate) * 100).toFixed(1)}%`
                            : '—'}
                        </td>
                        <td
                          className={`signal-table__mono ${(bt.total_pnl ?? bt.totalPnl ?? 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}
                        >
                          {bt.total_pnl != null || bt.totalPnl != null
                            ? `₹${Math.round(bt.total_pnl ?? bt.totalPnl).toLocaleString('en-IN')}`
                            : '—'}
                        </td>
                        <td className="signal-table__mono">
                          {bt.sharpe_ratio != null || bt.sharpeRatio != null
                            ? (bt.sharpe_ratio ?? bt.sharpeRatio).toFixed(2)
                            : '—'}
                        </td>
                        <td>
                          <button
                            className="settings-btn settings-btn--primary"
                            style={{
                              padding: '4px 10px',
                              fontSize: '0.7rem',
                            }}
                            onClick={() => handleLoadBacktest(bt)}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
