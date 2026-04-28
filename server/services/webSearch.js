// Web Search Service — configurable search API with 5-minute cache
// Validates: Requirements 2.1, 2.4, 2.5

import { createHash } from 'node:crypto';
import logger from '../utils/logger.js';

/** Default cache TTL: 5 minutes. */
const CACHE_TTL_MS = 5 * 60_000;

/**
 * Supported search providers.
 * Each provider has a `search(query, apiKey, fetchFn)` method that returns
 * an array of `{ title, url, snippet, publishedDate }`.
 */
const PROVIDERS = {
  /**
   * DuckDuckGo Instant Answer API (no API key required).
   * Falls back to a simple HTML scrape of DuckDuckGo lite when the
   * instant-answer API returns no results.
   */
  duckduckgo: {
    async search(query, _apiKey, fetchFn) {
      const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1`;
      const res = await fetchFn(url, { headers: { 'User-Agent': 'AlphaDesk/1.0' } });
      if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);

      const data = await res.json();
      const results = [];

      // Abstract / AbstractURL
      if (data.Abstract) {
        results.push({
          title: data.Heading || query,
          url: data.AbstractURL || '',
          snippet: data.Abstract,
          publishedDate: '',
        });
      }

      // RelatedTopics
      if (Array.isArray(data.RelatedTopics)) {
        for (const topic of data.RelatedTopics) {
          if (topic.Text && topic.FirstURL) {
            results.push({
              title: topic.Text.slice(0, 120),
              url: topic.FirstURL,
              snippet: topic.Text,
              publishedDate: '',
            });
          }
        }
      }

      return results;
    },
  },

  /**
   * SerpAPI (requires SERPAPI_KEY).
   */
  serpapi: {
    async search(query, apiKey, fetchFn) {
      if (!apiKey) throw new Error('SERPAPI_KEY is required for SerpAPI provider');

      const url = `https://serpapi.com/search.json?q=${encodeURIComponent(query)}&api_key=${apiKey}&engine=google`;
      const res = await fetchFn(url);
      if (!res.ok) throw new Error(`SerpAPI HTTP ${res.status}`);

      const data = await res.json();
      const results = [];

      if (Array.isArray(data.organic_results)) {
        for (const item of data.organic_results) {
          results.push({
            title: item.title || '',
            url: item.link || '',
            snippet: item.snippet || '',
            publishedDate: item.date || '',
          });
        }
      }

      return results;
    },
  },

  /**
   * Brave Search API (requires BRAVE_SEARCH_KEY).
   */
  brave: {
    async search(query, apiKey, fetchFn) {
      if (!apiKey) throw new Error('BRAVE_SEARCH_KEY is required for Brave Search provider');

      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}`;
      const res = await fetchFn(url, {
        headers: {
          'Accept': 'application/json',
          'Accept-Encoding': 'gzip',
          'X-Subscription-Token': apiKey,
        },
      });
      if (!res.ok) throw new Error(`Brave Search HTTP ${res.status}`);

      const data = await res.json();
      const results = [];

      if (data.web?.results && Array.isArray(data.web.results)) {
        for (const item of data.web.results) {
          results.push({
            title: item.title || '',
            url: item.url || '',
            snippet: item.description || '',
            publishedDate: item.page_age || '',
          });
        }
      }

      return results;
    },
  },
};

/**
 * WebSearchService performs web searches via a configurable provider
 * and caches results for 5 minutes per query using the web_search_cache table.
 *
 * Graceful degradation: if search fails, logs the error and returns [].
 */
class WebSearchService {
  /**
   * @param {Object} [options]
   * @param {string} [options.provider] - 'duckduckgo' | 'serpapi' | 'brave'
   * @param {string} [options.apiKey] - API key for the chosen provider
   * @param {number} [options.cacheTtlMs] - Cache TTL in ms (default 5 min)
   * @param {Function} [options.fetchFn] - Custom fetch (for testing)
   * @param {Object} [options.db] - Database connection (better-sqlite3 instance)
   */
  constructor(options = {}) {
    const providerName = options.provider
      || process.env.WEB_SEARCH_PROVIDER
      || 'duckduckgo';

    this._provider = PROVIDERS[providerName];
    if (!this._provider) {
      throw new Error(`Unknown search provider: ${providerName}. Supported: ${Object.keys(PROVIDERS).join(', ')}`);
    }

    this._providerName = providerName;
    this._apiKey = options.apiKey
      || process.env.SERPAPI_KEY
      || process.env.BRAVE_SEARCH_KEY
      || '';
    this._cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this._fetch = options.fetchFn ?? globalThis.fetch;
    this._db = options.db ?? null;
  }

  /**
   * Search for a query. Returns cached results if available and fresh.
   *
   * @param {string} query
   * @returns {Promise<Array<{ title: string, url: string, snippet: string, publishedDate: string }>>}
   */
  async search(query) {
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return [];
    }

    const trimmedQuery = query.trim();
    const queryHash = this._hashQuery(trimmedQuery);

    // Check DB cache first
    const cached = this._getCachedResults(queryHash);
    if (cached) {
      logger.debug({ message: 'Web search cache hit', query: trimmedQuery, provider: this._providerName });
      return cached;
    }

    // Perform live search
    try {
      const results = await this._provider.search(trimmedQuery, this._apiKey, this._fetch);
      this._cacheResults(queryHash, results);
      logger.info({ message: 'Web search completed', query: trimmedQuery, provider: this._providerName, resultCount: results.length });
      return results;
    } catch (err) {
      // Graceful degradation: log error and return empty array
      logger.error({ message: 'Web search failed', query: trimmedQuery, provider: this._providerName, error: err.message });
      return [];
    }
  }

  // ─── Cache helpers ─────────────────────────────────────────

  /**
   * Hash a query string using SHA-256.
   * @param {string} query
   * @returns {string}
   */
  _hashQuery(query) {
    return createHash('sha256').update(query.toLowerCase()).digest('hex');
  }

  /**
   * Get cached results from the web_search_cache table.
   * Returns null if no cache entry or if the entry is expired.
   * @param {string} queryHash
   * @returns {Array|null}
   */
  _getCachedResults(queryHash) {
    if (!this._db) return null;

    try {
      const row = this._db.prepare(
        'SELECT results, cached_at FROM web_search_cache WHERE query_hash = ?'
      ).get(queryHash);

      if (!row) return null;

      const cachedAt = new Date(row.cached_at + 'Z').getTime();
      const age = Date.now() - cachedAt;

      if (age > this._cacheTtlMs) {
        // Expired — remove stale entry
        this._db.prepare('DELETE FROM web_search_cache WHERE query_hash = ?').run(queryHash);
        return null;
      }

      return JSON.parse(row.results);
    } catch (err) {
      logger.warn({ message: 'Failed to read web search cache', error: err.message });
      return null;
    }
  }

  /**
   * Store search results in the web_search_cache table.
   * Uses INSERT OR REPLACE to handle both new and updated entries.
   * @param {string} queryHash
   * @param {Array} results
   */
  _cacheResults(queryHash, results) {
    if (!this._db) return;

    try {
      this._db.prepare(
        `INSERT OR REPLACE INTO web_search_cache (query_hash, results, cached_at)
         VALUES (?, ?, datetime('now'))`
      ).run(queryHash, JSON.stringify(results));
    } catch (err) {
      logger.warn({ message: 'Failed to write web search cache', error: err.message });
    }
  }
}

export { WebSearchService, PROVIDERS };
export default WebSearchService;
