import { useState, useEffect, useRef } from 'react';
import { TrendingUp, TrendingDown, AlertTriangle } from 'lucide-react';
import { getMarketLive } from '../services/api';

// Maps API keys to display labels
const INDICES = [
  { key: 'NIFTY 50', label: 'NIFTY 50', format: 'inr' },
  { key: 'BANK NIFTY', label: 'BANK NIFTY', format: 'inr' },
  { key: 'INDIA VIX', label: 'INDIA VIX', format: 'plain' },
  { key: 'SENSEX', label: 'SENSEX', format: 'inr' },
  { key: 'CRUDE OIL', label: 'CRUDE OIL', format: 'inr' },
  { key: 'USD/INR', label: 'USD/INR', format: 'rupee' },
];

function formatPrice(value, format) {
  if (value == null || value === 0) return '—';
  switch (format) {
    case 'rupee':
      return `₹${value.toFixed(2)}`;
    case 'plain':
      return value.toFixed(2);
    case 'inr':
    default:
      return `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }
}

export default function MarketTicker() {
  const [marketData, setMarketData] = useState(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState(false);
  const intervalRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      try {
        const result = await getMarketLive();
        if (cancelled) return;
        setMarketData(result.data);
        setStale(result.stale === true);
        setError(false);
      } catch {
        if (cancelled) return;
        // Keep last available data on error, just mark as error
        setError(true);
      }
    }

    fetchData();
    // Refresh every 60 seconds
    intervalRef.current = setInterval(fetchData, 60_000);

    return () => {
      cancelled = true;
      clearInterval(intervalRef.current);
    };
  }, []);

  // Loading state
  if (!marketData && !error) {
    return (
      <div className="flex items-center gap-6 overflow-x-auto px-4 py-2 scrollbar-hide">
        <span className="text-[var(--color-text-dim)] text-xs animate-pulse">Loading market data…</span>
      </div>
    );
  }

  // Error with no data at all
  if (!marketData && error) {
    return (
      <div className="flex items-center gap-6 overflow-x-auto px-4 py-2 scrollbar-hide">
        <span className="text-[var(--color-text-dim)] text-xs">Market data unavailable</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-6 overflow-x-auto px-4 py-2 scrollbar-hide">
      {stale && (
        <div className="flex items-center gap-1 shrink-0" title="Market data may be stale">
          <AlertTriangle size={12} className="text-[var(--color-amber)]" />
          <span className="text-[var(--color-amber)] text-[10px] font-medium">STALE</span>
        </div>
      )}
      {INDICES.map(({ key, label, format }) => {
        const data = marketData[key];
        if (!data || data.price === 0) return null;
        const isPositive = data.change >= 0;
        return (
          <div key={key} className="flex items-center gap-2 shrink-0">
            <span className="text-[var(--color-text-dim)] text-xs font-medium">{label}</span>
            <span className="font-mono text-sm font-bold text-[var(--color-text-primary)]">
              {formatPrice(data.price, format)}
            </span>
            <span className={`flex items-center gap-0.5 text-xs font-mono font-semibold ${isPositive ? 'text-[var(--color-green)]' : 'text-[var(--color-red)]'}`}>
              {isPositive ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
              {isPositive ? '+' : ''}{data.change.toFixed(2)}%
            </span>
          </div>
        );
      })}
    </div>
  );
}
