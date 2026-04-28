import { useState, useMemo } from 'react';
import { Download, ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { useTradeStore } from '../stores/tradeStore';
import { closeTrade as closeTradeApi } from '../services/api';
import { exportTradesCsv } from '../services/api';
import StatCard from '../components/StatCard';
import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis } from 'recharts';

const STATUS_FILTERS = ['ALL', 'OPEN', 'WIN', 'LOSS'];
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
const VIEW_TABS = ['TRADES', 'DAILY P&L', 'CHARGES'];

export default function TradeBook() {
  const trades = useTradeStore((s) => s.trades);
  const storeCloseTrade = useTradeStore((s) => s.closeTrade);

  // ─── State ───
  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);
  const [activeView, setActiveView] = useState('TRADES');

  // Close trade modal state
  const [closeModalTrade, setCloseModalTrade] = useState(null);
  const [exitPrice, setExitPrice] = useState('');
  const [closing, setClosing] = useState(false);

  // ─── Stats ───
  const stats = useMemo(() => {
    const closed = trades.filter(t => t.status === 'WIN' || t.status === 'LOSS');
    const wins = closed.filter(t => t.status === 'WIN');
    const totalPnl = closed.reduce((sum, t) => sum + (t.netPnl || 0), 0);
    const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + t.netPnl, 0) / wins.length : 0;
    const losses = closed.filter(t => t.status === 'LOSS');
    const avgLoss = losses.length > 0 ? Math.abs(losses.reduce((s, t) => s + t.netPnl, 0) / losses.length) : 0;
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
      bestTrade: closed.length > 0 ? Math.max(...closed.map(t => t.netPnl)) : 0,
      worstTrade: closed.length > 0 ? Math.min(...closed.map(t => t.netPnl)) : 0,
    };
  }, [trades]);

  // ─── Cumulative P&L curve ───
  const cumulativePnl = useMemo(() => {
    const result = [];
    let running = 0;
    [...trades].reverse().forEach((t, i) => {
      running += (t.netPnl || 0);
      result.push({ idx: i + 1, pnl: running, trade: t.id });
    });
    return result;
  }, [trades]);

  // ─── Filtered trades ───
  const filtered = useMemo(() => {
    return trades.filter((t) => {
      if (filter !== 'ALL' && t.status !== filter) return false;
      if (search && !t.instrument?.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [trades, filter, search]);

  // ─── Pagination ───
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * pageSize;
  const paginated = filtered.slice(startIdx, startIdx + pageSize);

  // ─── Daily P&L summary ───
  const dailyPnl = useMemo(() => {
    const closed = trades.filter(t => t.status === 'WIN' || t.status === 'LOSS');
    const grouped = {};
    closed.forEach(t => {
      // Use closedAt date, fallback to date field or createdAt
      const dateStr = t.closedAt
        ? new Date(t.closedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : t.date || 'Unknown';
      if (!grouped[dateStr]) {
        grouped[dateStr] = { date: dateStr, trades: 0, wins: 0, losses: 0, grossPnl: 0, charges: 0, netPnl: 0 };
      }
      grouped[dateStr].trades += 1;
      if (t.status === 'WIN') grouped[dateStr].wins += 1;
      if (t.status === 'LOSS') grouped[dateStr].losses += 1;
      grouped[dateStr].grossPnl += (t.grossPnl || 0);
      grouped[dateStr].charges += (t.charges || 0);
      grouped[dateStr].netPnl += (t.netPnl || 0);
    });
    return Object.values(grouped).sort((a, b) => {
      // Sort by date descending
      const da = new Date(a.date);
      const db = new Date(b.date);
      return db - da;
    });
  }, [trades]);

  // ─── Handlers ───
  const handleFilterChange = (f) => { setFilter(f); setPage(1); };
  const handleSearchChange = (e) => { setSearch(e.target.value); setPage(1); };
  const handlePageSizeChange = (e) => { setPageSize(Number(e.target.value)); setPage(1); };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await exportTradesCsv();
    } catch (err) {
      console.error('Export failed:', err);
    } finally {
      setExporting(false);
    }
  };

  const handleOpenCloseModal = (trade) => {
    setCloseModalTrade(trade);
    setExitPrice(trade.target || trade.entry || '');
    setClosing(false);
  };

  const handleCloseTrade = async () => {
    if (!closeModalTrade || !exitPrice) return;
    setClosing(true);
    try {
      // Try API first, fall back to local store
      try {
        await closeTradeApi(closeModalTrade.id, { exitPrice: Number(exitPrice) });
      } catch {
        // API may not be available, close locally
      }
      storeCloseTrade(closeModalTrade.id, Number(exitPrice));
      setCloseModalTrade(null);
      setExitPrice('');
    } catch (err) {
      console.error('Close trade failed:', err);
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Trade Book</h1>
          <p className="page-subtitle">Paper trading journal · {stats.total} trades</p>
        </div>
        <button
          className="settings-btn settings-btn--primary"
          onClick={handleExportCsv}
          disabled={exporting}
          id="export-trades-csv"
        >
          <Download size={14} />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      {/* Stats Grid */}
      <div className="dashboard-stats-grid">
        <StatCard label="Total P&L" value={`₹${stats.totalPnl.toLocaleString('en-IN')}`} icon="💰" trend={stats.totalPnl >= 0 ? 'up' : 'down'} color={stats.totalPnl >= 0 ? 'green' : 'red'} />
        <StatCard label="Win Rate" value={`${stats.winRate}%`} icon="📊" trend={stats.winRate >= 60 ? 'up' : 'down'} color={stats.winRate >= 60 ? 'green' : 'red'} subValue={`${stats.wins}W / ${stats.closed - stats.wins}L`} />
        <StatCard label="Profit Factor" value={stats.profitFactor} icon="⚖️" color="amber" subValue={`Avg W: ₹${stats.avgWin} | Avg L: ₹${stats.avgLoss}`} />
        <StatCard label="Best / Worst" value={`₹${stats.bestTrade}`} icon="🎯" color="green" subValue={`Worst: ₹${stats.worstTrade}`} />
      </div>

      {/* Cumulative P&L Chart */}
      <div className="dashboard-card dashboard-card--chart" style={{ marginBottom: '1.5rem' }}>
        <div className="dashboard-card__header">
          <h3 className="dashboard-card__title">Cumulative P&L</h3>
        </div>
        <div className="dashboard-chart-container">
          <ResponsiveContainer width="100%" height={160}>
            <AreaChart data={cumulativePnl} margin={{ top: 5, right: 5, left: 5, bottom: 5 }}>
              <defs>
                <linearGradient id="cumPnlGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#00e87a" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#00e87a" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="trade" tick={{ fill: '#6b7196', fontSize: 10 }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{ background: '#0f1120', border: '1px solid #1c1f35', borderRadius: 8, fontSize: 12, color: '#e2e5f5' }}
                formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, 'Cum. P&L']}
              />
              <Area type="monotone" dataKey="pnl" stroke="#00e87a" strokeWidth={2} fill="url(#cumPnlGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* View Tabs */}
      <div className="signal-filters" style={{ marginBottom: '1rem' }}>
        <div className="signal-filter-tabs">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab}
              className={`filter-tab ${activeView === tab ? 'filter-tab--active' : ''}`}
              onClick={() => setActiveView(tab)}
              id={`view-${tab.toLowerCase().replace(/\s+/g, '-')}`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* ─── TRADES VIEW ─── */}
      {activeView === 'TRADES' && (
        <>
          {/* Filters */}
          <div className="signal-filters">
            <div className="signal-filter-tabs">
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f}
                  className={`filter-tab ${filter === f ? 'filter-tab--active' : ''}`}
                  onClick={() => handleFilterChange(f)}
                  id={`filter-${f.toLowerCase()}`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="signal-search">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search instrument..."
                value={search}
                onChange={handleSearchChange}
                className="signal-search__input"
                id="trade-search-input"
              />
            </div>
          </div>

          {/* Trades Table */}
          <div className="signal-table-wrapper">
            <table className="signal-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Date</th>
                  <th>Instrument</th>
                  <th>Lots</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Gross P&L</th>
                  <th>Charges</th>
                  <th>Net P&L</th>
                  <th>Status</th>
                  <th>Signal</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginated.map((t) => (
                  <tr key={t.id} className="signal-table__row">
                    <td className="signal-table__id">{t.id}</td>
                    <td className="signal-table__date">{t.date}</td>
                    <td className="signal-table__instrument">{t.instrument}</td>
                    <td className="signal-table__mono">{t.lots} × {t.lotSize}</td>
                    <td className="signal-table__mono">₹{t.entry}</td>
                    <td className="signal-table__mono">{t.exit ? `₹${t.exit}` : '—'}</td>
                    <td className={`signal-table__mono ${(t.grossPnl || 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                      {t.grossPnl != null ? `${t.grossPnl >= 0 ? '+' : ''}₹${t.grossPnl?.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td className="signal-table__mono signal-table__dim">
                      {t.charges != null ? `₹${t.charges}` : '—'}
                    </td>
                    <td className={`signal-table__mono font-bold ${(t.netPnl || 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                      {t.netPnl != null ? `${t.netPnl >= 0 ? '+' : ''}₹${t.netPnl?.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td>
                      <span className={`signal-status signal-status--${t.status.toLowerCase()}`}>{t.status}</span>
                    </td>
                    <td className="signal-table__id">{t.signalId || '—'}</td>
                    <td>
                      {t.status === 'OPEN' && (
                        <button
                          className="settings-btn settings-btn--danger"
                          style={{ padding: '4px 10px', fontSize: '0.7rem' }}
                          onClick={() => handleOpenCloseModal(t)}
                          id={`close-trade-${t.id}`}
                        >
                          Close Trade
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {paginated.length === 0 && (
                  <tr>
                    <td colSpan={12} style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)' }}>
                      No trades found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <div className="pagination-controls">
            <div className="pagination-controls__left">
              <label className="pagination-controls__label" htmlFor="trade-page-size-select">
                Rows per page:
              </label>
              <select
                id="trade-page-size-select"
                className="pagination-controls__select"
                value={pageSize}
                onChange={handlePageSizeChange}
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </div>
            <div className="pagination-controls__right">
              <span className="pagination-controls__info">
                {filtered.length === 0
                  ? '0 of 0'
                  : `${startIdx + 1}–${Math.min(startIdx + pageSize, filtered.length)} of ${filtered.length}`}
              </span>
              <button
                className="pagination-controls__btn"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="Previous page"
                id="trade-pagination-prev"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                className="pagination-controls__btn"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                aria-label="Next page"
                id="trade-pagination-next"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </>
      )}

      {/* ─── DAILY P&L VIEW ─── */}
      {activeView === 'DAILY P&L' && (
        <div className="signal-table-wrapper">
          <table className="signal-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Trades</th>
                <th>Wins</th>
                <th>Losses</th>
                <th>Win Rate</th>
                <th>Gross P&L</th>
                <th>Charges</th>
                <th>Net P&L</th>
              </tr>
            </thead>
            <tbody>
              {dailyPnl.map((day) => (
                <tr key={day.date} className="signal-table__row">
                  <td className="signal-table__date" style={{ fontWeight: 600 }}>{day.date}</td>
                  <td className="signal-table__mono">{day.trades}</td>
                  <td className="signal-table__mono signal-table__green">{day.wins}</td>
                  <td className="signal-table__mono signal-table__red">{day.losses}</td>
                  <td className="signal-table__mono">
                    {day.trades > 0 ? Math.round((day.wins / day.trades) * 100) : 0}%
                  </td>
                  <td className={`signal-table__mono ${Math.round(day.grossPnl) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                    {Math.round(day.grossPnl) >= 0 ? '+' : ''}₹{Math.round(day.grossPnl).toLocaleString('en-IN')}
                  </td>
                  <td className="signal-table__mono signal-table__dim">
                    ₹{Math.round(day.charges).toLocaleString('en-IN')}
                  </td>
                  <td className={`signal-table__mono font-bold ${Math.round(day.netPnl) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                    {Math.round(day.netPnl) >= 0 ? '+' : ''}₹{Math.round(day.netPnl).toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
              {dailyPnl.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)' }}>
                    No closed trades yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {/* Daily P&L totals row */}
          {dailyPnl.length > 0 && (
            <div style={{
              display: 'flex', justifyContent: 'flex-end', gap: '1.5rem',
              padding: '0.75rem 1rem', borderTop: '1px solid var(--color-border-default)',
              background: 'var(--color-bg-surface)', borderRadius: '0 0 12px 12px',
              fontSize: '0.8rem', fontFamily: 'var(--font-mono)',
            }}>
              <span style={{ color: 'var(--color-text-dim)' }}>
                Total Days: <strong>{dailyPnl.length}</strong>
              </span>
              <span style={{ color: 'var(--color-text-dim)' }}>
                Total Trades: <strong>{dailyPnl.reduce((s, d) => s + d.trades, 0)}</strong>
              </span>
              <span style={{
                color: dailyPnl.reduce((s, d) => s + d.netPnl, 0) >= 0 ? 'var(--color-green)' : 'var(--color-red)',
                fontWeight: 700,
              }}>
                Net P&L: ₹{Math.round(dailyPnl.reduce((s, d) => s + d.netPnl, 0)).toLocaleString('en-IN')}
              </span>
            </div>
          )}
        </div>
      )}

      {/* ─── CHARGES VIEW ─── */}
      {activeView === 'CHARGES' && (
        <div className="signal-table-wrapper">
          <table className="signal-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Instrument</th>
                <th>Gross P&L</th>
                <th>Brokerage</th>
                <th>STT</th>
                <th>Txn Charges</th>
                <th>GST</th>
                <th>SEBI Fee</th>
                <th>Stamp Duty</th>
                <th>Total Charges</th>
                <th>Net P&L</th>
              </tr>
            </thead>
            <tbody>
              {trades
                .filter(t => t.status === 'WIN' || t.status === 'LOSS')
                .map((t) => (
                  <tr key={t.id} className="signal-table__row">
                    <td className="signal-table__id">{t.id}</td>
                    <td className="signal-table__instrument">{t.instrument}</td>
                    <td className={`signal-table__mono ${(t.grossPnl || 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                      {t.grossPnl != null ? `${t.grossPnl >= 0 ? '+' : ''}₹${t.grossPnl?.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td className="signal-table__mono signal-table__dim">₹{t.brokerage ?? 0}</td>
                    <td className="signal-table__mono signal-table__dim">₹{t.stt ?? 0}</td>
                    <td className="signal-table__mono signal-table__dim">₹{t.transactionCharges ?? 0}</td>
                    <td className="signal-table__mono signal-table__dim">₹{t.gst ?? 0}</td>
                    <td className="signal-table__mono signal-table__dim">₹{t.sebiFee ?? 0}</td>
                    <td className="signal-table__mono signal-table__dim">₹{t.stampDuty ?? 0}</td>
                    <td className="signal-table__mono" style={{ fontWeight: 600 }}>
                      ₹{t.charges ?? 0}
                    </td>
                    <td className={`signal-table__mono font-bold ${(t.netPnl || 0) >= 0 ? 'signal-table__green' : 'signal-table__red'}`}>
                      {t.netPnl != null ? `${t.netPnl >= 0 ? '+' : ''}₹${t.netPnl?.toLocaleString('en-IN')}` : '—'}
                    </td>
                  </tr>
                ))}
              {trades.filter(t => t.status === 'WIN' || t.status === 'LOSS').length === 0 && (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: '2rem', color: 'var(--color-text-muted)' }}>
                    No closed trades yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ─── Close Trade Modal ─── */}
      {closeModalTrade && (
        <div
          className="trade-close-overlay"
          onClick={() => setCloseModalTrade(null)}
        >
          <div
            className="trade-close-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="trade-close-modal__header">
              <h3 style={{ margin: 0, fontSize: '0.95rem' }}>Close Trade</h3>
              <button
                className="trade-close-modal__close-btn"
                onClick={() => setCloseModalTrade(null)}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>
            <div className="trade-close-modal__body">
              <div style={{ marginBottom: '0.75rem' }}>
                <span style={{ color: 'var(--color-text-dim)', fontSize: '0.75rem' }}>Instrument</span>
                <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{closeModalTrade.instrument}</div>
              </div>
              <div style={{ display: 'flex', gap: '1rem', marginBottom: '0.75rem' }}>
                <div>
                  <span style={{ color: 'var(--color-text-dim)', fontSize: '0.75rem' }}>Entry</span>
                  <div style={{ fontFamily: 'var(--font-mono)' }}>₹{closeModalTrade.entry}</div>
                </div>
                <div>
                  <span style={{ color: 'var(--color-text-dim)', fontSize: '0.75rem' }}>Lots</span>
                  <div style={{ fontFamily: 'var(--font-mono)' }}>{closeModalTrade.lots} × {closeModalTrade.lotSize}</div>
                </div>
              </div>
              <div style={{ marginBottom: '0.75rem' }}>
                <label
                  htmlFor="exit-price-input"
                  style={{ display: 'block', color: 'var(--color-text-dim)', fontSize: '0.75rem', marginBottom: '0.25rem' }}
                >
                  Exit Price (₹)
                </label>
                <input
                  id="exit-price-input"
                  type="number"
                  step="0.5"
                  value={exitPrice}
                  onChange={(e) => setExitPrice(e.target.value)}
                  className="trade-close-modal__input"
                  autoFocus
                />
              </div>
              {exitPrice && (
                <div style={{
                  padding: '0.5rem 0.75rem', borderRadius: 8,
                  background: 'var(--color-bg-surface)', fontSize: '0.8rem',
                  fontFamily: 'var(--font-mono)',
                }}>
                  <span style={{ color: 'var(--color-text-dim)' }}>Est. Gross P&L: </span>
                  {(() => {
                    const dir = closeModalTrade.action === 'BUY' ? 1 : -1;
                    const gross = dir * (Number(exitPrice) - closeModalTrade.entry) * closeModalTrade.lots * closeModalTrade.lotSize;
                    return (
                      <span style={{ color: gross >= 0 ? 'var(--color-green)' : 'var(--color-red)', fontWeight: 700 }}>
                        {gross >= 0 ? '+' : ''}₹{Math.round(gross).toLocaleString('en-IN')}
                      </span>
                    );
                  })()}
                </div>
              )}
            </div>
            <div className="trade-close-modal__footer">
              <button
                className="settings-btn"
                onClick={() => setCloseModalTrade(null)}
                style={{ flex: 1 }}
              >
                Cancel
              </button>
              <button
                className="settings-btn settings-btn--danger"
                onClick={handleCloseTrade}
                disabled={!exitPrice || closing}
                style={{ flex: 1 }}
                id="confirm-close-trade"
              >
                {closing ? 'Closing…' : 'Close Trade'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
