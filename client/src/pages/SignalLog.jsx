import { useState, useMemo } from 'react';
import { TrendingUp, TrendingDown, Search, Download, ChevronLeft, ChevronRight } from 'lucide-react';
import { useSignalStore } from '../stores/signalStore';
import { exportSignalsCsv } from '../services/api';

const STATUS_FILTERS = ['ALL', 'ACTIVE', 'WIN', 'LOSS', 'VETOED'];
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

export default function SignalLog() {
  const signals = useSignalStore((s) => s.signals);

  const stats = useMemo(() => {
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

  const [filter, setFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [exporting, setExporting] = useState(false);

  const filtered = useMemo(() => {
    return signals.filter((s) => {
      if (filter !== 'ALL' && s.status !== filter) return false;
      if (search && !s.instrument.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [signals, filter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));

  // Reset to page 1 when filter/search/pageSize changes
  const safeCurrentPage = Math.min(page, totalPages);
  if (safeCurrentPage !== page) {
    // Will be corrected on next render
  }

  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * pageSize;
  const paginated = filtered.slice(startIdx, startIdx + pageSize);

  const handleFilterChange = (f) => {
    setFilter(f);
    setPage(1);
  };

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const handlePageSizeChange = (e) => {
    setPageSize(Number(e.target.value));
    setPage(1);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await exportSignalsCsv();
    } catch (err) {
      console.error('Export failed:', err);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Signal Log</h1>
          <p className="page-subtitle">{stats.total} total signals · {stats.winRate}% win rate</p>
        </div>
        <button
          className="settings-btn settings-btn--primary"
          onClick={handleExportCsv}
          disabled={exporting}
          id="export-signals-csv"
        >
          <Download size={14} />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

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
            id="signal-search-input"
          />
        </div>
      </div>

      {/* Signal Table */}
      <div className="signal-table-wrapper">
        <table className="signal-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Date</th>
              <th>Instrument</th>
              <th>Dir</th>
              <th>Entry</th>
              <th>Target</th>
              <th>SL</th>
              <th>Conf</th>
              <th>Consensus</th>
              <th>Status</th>
              <th>P&L</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {paginated.map((sig) => (
              <tr key={sig.id} className="signal-table__row">
                <td className="signal-table__id">{sig.id}</td>
                <td className="signal-table__date">{sig.date}</td>
                <td className="signal-table__instrument">{sig.instrument}</td>
                <td>
                  <span className={`signal-dir ${sig.direction === 'BULL' ? 'signal-dir--bull' : 'signal-dir--bear'}`}>
                    {sig.direction === 'BULL' ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {sig.direction}
                  </span>
                </td>
                <td className="signal-table__mono">₹{sig.entry}</td>
                <td className="signal-table__mono signal-table__green">₹{sig.target}</td>
                <td className="signal-table__mono signal-table__red">₹{sig.sl}</td>
                <td className="signal-table__conf">{sig.confidence}%</td>
                <td className="signal-table__consensus">{sig.consensus}</td>
                <td>
                  <span className={`signal-status signal-status--${sig.status.toLowerCase()}`}>{sig.status}</span>
                </td>
                <td className={`signal-table__mono ${sig.pnl !== null ? (sig.pnl >= 0 ? 'signal-table__green' : 'signal-table__red') : ''}`}>
                  {sig.pnl !== null ? `${sig.pnl >= 0 ? '+' : ''}${sig.pnl}%` : '—'}
                </td>
                <td>
                  <span className={`risk-badge risk-badge--${sig.riskVerdict.toLowerCase()}`}>{sig.riskVerdict}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      <div className="pagination-controls">
        <div className="pagination-controls__left">
          <label className="pagination-controls__label" htmlFor="page-size-select">
            Rows per page:
          </label>
          <select
            id="page-size-select"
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
            id="pagination-prev"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            className="pagination-controls__btn"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
            aria-label="Next page"
            id="pagination-next"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
