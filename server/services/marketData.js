// Market Data Service — fetches real-time data from NSE/BSE
// Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.9

import logger from '../utils/logger.js';
import { isMarketHours } from '../utils/scheduler.js';

const NSE_BASE_URL = 'https://www.nseindia.com';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  Referer: NSE_BASE_URL,
};

/** Default cache TTL in milliseconds (60 seconds during market hours). */
const CACHE_TTL_MS = 60_000;

/**
 * Simple in-memory cache entry.
 * @typedef {{ data: any, timestamp: number }} CacheEntry
 */

/**
 * MarketDataService fetches real-time market data from NSE/BSE.
 *
 * - During market hours: fetches fresh data, caches with 60s TTL.
 * - Outside market hours: serves last available (closing) data.
 * - On fetch failure: returns cached data with `stale: true`.
 */
class MarketDataService {
  /**
   * @param {Object} [options]
   * @param {number} [options.cacheTtlMs] - Cache TTL in ms (default 60 000)
   * @param {Function} [options.fetchFn] - Custom fetch implementation (for testing)
   * @param {Function} [options.isMarketOpenFn] - Custom market-hours check (for testing)
   */
  constructor(options = {}) {
    this._cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this._fetch = options.fetchFn ?? globalThis.fetch;
    this._isMarketOpenFn = options.isMarketOpenFn ?? (() => isMarketHours());

    /** @type {Map<string, CacheEntry>} */
    this._cache = new Map();

    /** NSE session cookies (needed for API access). */
    this._cookies = '';
    this._cookieTimestamp = 0;
    this._cookieTtlMs = 5 * 60_000; // refresh cookies every 5 min
  }

  // ─── Public API ────────────────────────────────────────────

  /**
   * Get live index prices for NIFTY 50, BANK NIFTY, SENSEX, India VIX, Crude Oil, USD/INR.
   * @returns {Promise<{ data: Record<string, { price: number, change: number, prevClose: number, timestamp: string }>, stale: boolean }>}
   */
  async getLiveIndices() {
    const cacheKey = 'indices';

    if (!this._isMarketOpenFn()) {
      return this._serveCachedOrDefault(cacheKey, this._defaultIndices());
    }

    const cached = this._getFromCache(cacheKey);
    if (cached) return { data: cached.data, stale: false };

    try {
      await this._ensureCookies();

      const [nseData, niftyData] = await Promise.all([
        this._fetchJson(`${NSE_BASE_URL}/api/allIndices`),
        this._fetchJson(`${NSE_BASE_URL}/api/equity-stockIndices?index=NIFTY%2050`),
      ]);

      const indices = this._parseIndices(nseData, niftyData);
      this._setCache(cacheKey, indices);
      return { data: indices, stale: false };
    } catch (err) {
      logger.error({ message: 'Failed to fetch live indices', error: err.message });
      return this._serveCachedOrDefault(cacheKey, this._defaultIndices(), true);
    }
  }

  /**
   * Get full options chain for an index.
   * @param {string} index - 'NIFTY' | 'BANKNIFTY'
   * @param {string} expiry - Expiry date string (YYYY-MM-DD)
   * @returns {Promise<{ data: { strikes: Array<{ strike: number, ceOI: number, ceVolume: number, ceIV: number, ceLTP: number, peOI: number, peVolume: number, peIV: number, peLTP: number }>, timestamp: string }, stale: boolean }>}
   */
  async getOptionsChain(index, expiry) {
    const cacheKey = `options:${index}:${expiry}`;

    if (!this._isMarketOpenFn()) {
      return this._serveCachedOrDefault(cacheKey, this._defaultOptionsChain());
    }

    const cached = this._getFromCache(cacheKey);
    if (cached) return { data: cached.data, stale: false };

    try {
      await this._ensureCookies();

      const symbol = index === 'BANKNIFTY' ? 'BANKNIFTY' : 'NIFTY';
      const url = `${NSE_BASE_URL}/api/option-chain-indices?symbol=${symbol}`;
      const raw = await this._fetchJson(url);

      const chain = this._parseOptionsChain(raw, expiry);
      this._setCache(cacheKey, chain);
      return { data: chain, stale: false };
    } catch (err) {
      logger.error({ message: `Failed to fetch options chain for ${index}`, error: err.message });
      return this._serveCachedOrDefault(cacheKey, this._defaultOptionsChain(), true);
    }
  }

  /**
   * Get FII/DII flow data.
   * @returns {Promise<{ data: { fii: { cash: number, fo: number }, dii: { cash: number, fo: number }, trend: Array }, stale: boolean }>}
   */
  async getFiiDiiFlows() {
    const cacheKey = 'fii-dii';

    if (!this._isMarketOpenFn()) {
      return this._serveCachedOrDefault(cacheKey, this._defaultFiiDii());
    }

    const cached = this._getFromCache(cacheKey);
    if (cached) return { data: cached.data, stale: false };

    try {
      await this._ensureCookies();

      const raw = await this._fetchJson(`${NSE_BASE_URL}/api/fiidiiActivity/WEB`);
      const flows = this._parseFiiDii(raw);
      this._setCache(cacheKey, flows);
      return { data: flows, stale: false };
    } catch (err) {
      logger.error({ message: 'Failed to fetch FII/DII flows', error: err.message });
      return this._serveCachedOrDefault(cacheKey, this._defaultFiiDii(), true);
    }
  }

  /**
   * Check if currently within market hours (9:15 AM – 3:30 PM IST, trading days).
   * @returns {boolean}
   */
  isMarketOpen() {
    return this._isMarketOpenFn();
  }

  /**
   * Clear all cached data. Useful for testing.
   */
  clearCache() {
    this._cache.clear();
    this._cookies = '';
    this._cookieTimestamp = 0;
  }

  // ─── Cache helpers ─────────────────────────────────────────

  /**
   * @param {string} key
   * @returns {CacheEntry|null}
   */
  _getFromCache(key) {
    const entry = this._cache.get(key);
    if (!entry) return null;

    const age = Date.now() - entry.timestamp;
    if (age <= this._cacheTtlMs) return entry;

    return null; // expired
  }

  /**
   * @param {string} key
   * @param {any} data
   */
  _setCache(key, data) {
    this._cache.set(key, { data, timestamp: Date.now() });
  }

  /**
   * Return cached data (even if stale) or a default value.
   * Includes a staleness indicator.
   * @param {string} key
   * @param {any} defaultData
   * @param {boolean} [forcedStale=false] - true when we know the fetch failed
   * @returns {{ data: any, stale: boolean }}
   */
  _serveCachedOrDefault(key, defaultData, forcedStale = false) {
    const entry = this._cache.get(key);
    if (entry) {
      const age = Date.now() - entry.timestamp;
      const stale = forcedStale || age > this._cacheTtlMs;
      return { data: entry.data, stale };
    }
    return { data: defaultData, stale: true };
  }

  // ─── HTTP helpers ──────────────────────────────────────────

  /**
   * Ensure we have valid NSE session cookies.
   * NSE requires a prior visit to the homepage to set cookies.
   */
  async _ensureCookies() {
    const now = Date.now();
    if (this._cookies && now - this._cookieTimestamp < this._cookieTtlMs) {
      return;
    }

    try {
      const res = await this._fetch(NSE_BASE_URL, {
        headers: DEFAULT_HEADERS,
        redirect: 'follow',
      });

      const setCookies = res.headers?.getSetCookie?.() ?? [];
      this._cookies = setCookies
        .map((c) => c.split(';')[0])
        .join('; ');
      this._cookieTimestamp = now;
    } catch (err) {
      logger.warn({ message: 'Failed to refresh NSE cookies', error: err.message });
      // Continue with existing cookies (may still work)
    }
  }

  /**
   * Fetch JSON from a URL with NSE headers and cookies.
   * @param {string} url
   * @returns {Promise<any>}
   */
  async _fetchJson(url) {
    const headers = {
      ...DEFAULT_HEADERS,
      ...(this._cookies ? { Cookie: this._cookies } : {}),
    };

    const res = await this._fetch(url, { headers });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }

    return res.json();
  }

  // ─── Response parsers ──────────────────────────────────────

  /**
   * Parse index data from NSE allIndices and equity-stockIndices responses.
   */
  _parseIndices(allIndicesData, niftyData) {
    const result = {};
    const timestamp = new Date().toISOString();

    // Helper to extract an index from the allIndices response
    const findIndex = (data, name) => {
      if (!data?.data) return null;
      return data.data.find(
        (item) => item.index === name || item.indexSymbol === name
      );
    };

    // NIFTY 50
    const nifty = findIndex(allIndicesData, 'NIFTY 50');
    if (nifty) {
      result['NIFTY 50'] = {
        price: nifty.last ?? nifty.closePrice ?? 0,
        change: nifty.percentChange ?? 0,
        prevClose: nifty.previousClose ?? 0,
        timestamp,
      };
    } else {
      result['NIFTY 50'] = { price: 0, change: 0, prevClose: 0, timestamp };
    }

    // BANK NIFTY
    const bankNifty = findIndex(allIndicesData, 'NIFTY BANK');
    if (bankNifty) {
      result['BANK NIFTY'] = {
        price: bankNifty.last ?? bankNifty.closePrice ?? 0,
        change: bankNifty.percentChange ?? 0,
        prevClose: bankNifty.previousClose ?? 0,
        timestamp,
      };
    } else {
      result['BANK NIFTY'] = { price: 0, change: 0, prevClose: 0, timestamp };
    }

    // SENSEX — not available from NSE, use placeholder or separate BSE call
    const sensex = findIndex(allIndicesData, 'BSE SENSEX') ?? findIndex(allIndicesData, 'SENSEX');
    result['SENSEX'] = sensex
      ? { price: sensex.last ?? sensex.closePrice ?? 0, change: sensex.percentChange ?? 0, prevClose: sensex.previousClose ?? 0, timestamp }
      : { price: 0, change: 0, prevClose: 0, timestamp };

    // India VIX
    const vix = findIndex(allIndicesData, 'INDIA VIX');
    result['INDIA VIX'] = vix
      ? { price: vix.last ?? vix.closePrice ?? 0, change: vix.percentChange ?? 0, prevClose: vix.previousClose ?? 0, timestamp }
      : { price: 0, change: 0, prevClose: 0, timestamp };

    // Crude Oil — typically from MCX, use NSE commodity index if available
    const crude = findIndex(allIndicesData, 'NIFTY COMMODITIES') ?? findIndex(allIndicesData, 'CRUDE OIL');
    result['CRUDE OIL'] = crude
      ? { price: crude.last ?? crude.closePrice ?? 0, change: crude.percentChange ?? 0, prevClose: crude.previousClose ?? 0, timestamp }
      : { price: 0, change: 0, prevClose: 0, timestamp };

    // USD/INR — use NIFTY financial services as proxy or direct if available
    const usdinr = findIndex(allIndicesData, 'USD/INR') ?? findIndex(allIndicesData, 'USDINR');
    result['USD/INR'] = usdinr
      ? { price: usdinr.last ?? usdinr.closePrice ?? 0, change: usdinr.percentChange ?? 0, prevClose: usdinr.previousClose ?? 0, timestamp }
      : { price: 0, change: 0, prevClose: 0, timestamp };

    return result;
  }

  /**
   * Parse options chain data from NSE option-chain-indices response.
   */
  _parseOptionsChain(raw, expiry) {
    const timestamp = new Date().toISOString();
    const strikes = [];

    if (!raw?.records?.data) {
      return { strikes, timestamp };
    }

    // Filter by expiry if provided
    const records = expiry
      ? raw.records.data.filter((r) => {
          // NSE uses DD-Mon-YYYY format (e.g., "30-Jan-2025")
          // We accept both NSE format and YYYY-MM-DD
          const expiryDate = r.expiryDate ?? '';
          return expiryDate === expiry || this._normalizeDate(expiryDate) === expiry;
        })
      : raw.records.data;

    for (const record of records) {
      const strike = record.strikePrice;
      const ce = record.CE ?? {};
      const pe = record.PE ?? {};

      strikes.push({
        strike,
        ceOI: ce.openInterest ?? 0,
        ceVolume: ce.totalTradedVolume ?? 0,
        ceIV: ce.impliedVolatility ?? 0,
        ceLTP: ce.lastPrice ?? 0,
        peOI: pe.openInterest ?? 0,
        peVolume: pe.totalTradedVolume ?? 0,
        peIV: pe.impliedVolatility ?? 0,
        peLTP: pe.lastPrice ?? 0,
      });
    }

    return { strikes, timestamp };
  }

  /**
   * Parse FII/DII flow data from NSE fiidiiActivity response.
   */
  _parseFiiDii(raw) {
    const result = {
      fii: { cash: 0, fo: 0 },
      dii: { cash: 0, fo: 0 },
      trend: [],
    };

    if (!raw) return result;

    // NSE returns an array or object with FII/DII data
    const data = Array.isArray(raw) ? raw : raw.data ?? [];

    for (const entry of data) {
      const category = (entry.category ?? '').toUpperCase();
      const buyValue = parseFloat(entry.buyValue ?? entry.netValue ?? 0) || 0;
      const sellValue = parseFloat(entry.sellValue ?? 0) || 0;
      const netValue = parseFloat(entry.netValue ?? (buyValue - sellValue)) || 0;

      if (category.includes('FII') || category.includes('FPI')) {
        if (category.includes('F&O') || category.includes('DERIVATIVE')) {
          result.fii.fo = netValue;
        } else {
          result.fii.cash = netValue;
        }
      } else if (category.includes('DII')) {
        if (category.includes('F&O') || category.includes('DERIVATIVE')) {
          result.dii.fo = netValue;
        } else {
          result.dii.cash = netValue;
        }
      }

      result.trend.push({
        date: entry.date ?? new Date().toISOString().split('T')[0],
        category: entry.category ?? '',
        netValue,
      });
    }

    return result;
  }

  // ─── Utility helpers ───────────────────────────────────────

  /**
   * Normalize NSE date format (DD-Mon-YYYY) to YYYY-MM-DD.
   */
  _normalizeDate(dateStr) {
    if (!dateStr) return '';
    // Already in YYYY-MM-DD format
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;

    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return dateStr;
      return d.toISOString().split('T')[0];
    } catch {
      return dateStr;
    }
  }

  /**
   * Default indices data (zeros) used when no cache and no fetch available.
   */
  _defaultIndices() {
    const timestamp = new Date().toISOString();
    const empty = { price: 0, change: 0, prevClose: 0, timestamp };
    return {
      'NIFTY 50': { ...empty },
      'BANK NIFTY': { ...empty },
      'SENSEX': { ...empty },
      'INDIA VIX': { ...empty },
      'CRUDE OIL': { ...empty },
      'USD/INR': { ...empty },
    };
  }

  /**
   * Default options chain data.
   */
  _defaultOptionsChain() {
    return { strikes: [], timestamp: new Date().toISOString() };
  }

  /**
   * Default FII/DII data.
   */
  _defaultFiiDii() {
    return {
      fii: { cash: 0, fo: 0 },
      dii: { cash: 0, fo: 0 },
      trend: [],
    };
  }
}

export { MarketDataService };
export default MarketDataService;
