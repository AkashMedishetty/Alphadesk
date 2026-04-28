import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebSearchService, PROVIDERS } from '../../services/webSearch.js';

// Suppress logger output during tests
vi.mock('../../utils/logger.js', () => ({
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// ─── Helpers ─────────────────────────────────────────────────

function mockResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function sampleDuckDuckGoResponse() {
  return {
    Heading: 'NIFTY Market News',
    Abstract: 'Latest NIFTY 50 market analysis and news.',
    AbstractURL: 'https://example.com/nifty',
    RelatedTopics: [
      {
        Text: 'NIFTY 50 rises 1.2% on strong FII inflows',
        FirstURL: 'https://example.com/nifty-rises',
      },
      {
        Text: 'Bank NIFTY hits all-time high amid rate cut expectations',
        FirstURL: 'https://example.com/banknifty-high',
      },
    ],
  };
}

function sampleSerpApiResponse() {
  return {
    organic_results: [
      {
        title: 'NIFTY Market Update',
        link: 'https://example.com/nifty-update',
        snippet: 'NIFTY 50 closed at 23100 today.',
        date: '2025-01-15',
      },
      {
        title: 'Bank NIFTY Analysis',
        link: 'https://example.com/banknifty',
        snippet: 'Bank NIFTY shows bullish momentum.',
        date: '2025-01-15',
      },
    ],
  };
}

function sampleBraveResponse() {
  return {
    web: {
      results: [
        {
          title: 'India VIX drops to 14',
          url: 'https://example.com/vix',
          description: 'India VIX fell sharply indicating low volatility.',
          page_age: '2025-01-15',
        },
      ],
    },
  };
}

/** Create a minimal in-memory mock of better-sqlite3 for cache testing. */
function createMockDb() {
  const store = new Map();

  return {
    prepare(sql) {
      return {
        get(queryHash) {
          if (sql.includes('SELECT')) {
            const entry = store.get(queryHash);
            return entry || undefined;
          }
        },
        run(...args) {
          if (sql.includes('INSERT OR REPLACE')) {
            const [queryHash, results] = args;
            store.set(queryHash, {
              results,
              cached_at: new Date().toISOString().replace('T', ' ').replace('Z', ''),
            });
          } else if (sql.includes('DELETE')) {
            store.delete(args[0]);
          }
        },
      };
    },
    _store: store,
  };
}

// ─── Tests ───────────────────────────────────────────────────

describe('WebSearchService', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── Constructor ─────────────────────────────────────────

  describe('constructor', () => {
    it('defaults to duckduckgo provider', () => {
      const service = new WebSearchService({ fetchFn: fetchMock });
      expect(service._providerName).toBe('duckduckgo');
    });

    it('accepts a custom provider', () => {
      const service = new WebSearchService({ provider: 'serpapi', fetchFn: fetchMock });
      expect(service._providerName).toBe('serpapi');
    });

    it('throws for unknown provider', () => {
      expect(() => new WebSearchService({ provider: 'unknown' })).toThrow('Unknown search provider');
    });
  });

  // ─── DuckDuckGo provider ─────────────────────────────────

  describe('DuckDuckGo provider', () => {
    it('returns results from DuckDuckGo API', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('NIFTY market news');

      expect(results).toHaveLength(3); // 1 abstract + 2 related topics
      expect(results[0].title).toBe('NIFTY Market News');
      expect(results[0].url).toBe('https://example.com/nifty');
      expect(results[0].snippet).toBe('Latest NIFTY 50 market analysis and news.');
      expect(results[1].url).toBe('https://example.com/nifty-rises');
    });

    it('returns empty array when DuckDuckGo returns no results', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse({ Abstract: '', RelatedTopics: [] }));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('obscure query');

      expect(results).toEqual([]);
    });
  });

  // ─── SerpAPI provider ────────────────────────────────────

  describe('SerpAPI provider', () => {
    it('returns results from SerpAPI', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleSerpApiResponse()));

      const service = new WebSearchService({
        provider: 'serpapi',
        apiKey: 'test-key',
        fetchFn: fetchMock,
      });
      const results = await service.search('NIFTY update');

      expect(results).toHaveLength(2);
      expect(results[0].title).toBe('NIFTY Market Update');
      expect(results[0].url).toBe('https://example.com/nifty-update');
      expect(results[0].publishedDate).toBe('2025-01-15');
    });

    it('fails gracefully when no API key is provided', async () => {
      const service = new WebSearchService({
        provider: 'serpapi',
        apiKey: '',
        fetchFn: fetchMock,
      });
      const results = await service.search('test');

      expect(results).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // ─── Brave Search provider ───────────────────────────────

  describe('Brave Search provider', () => {
    it('returns results from Brave Search', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleBraveResponse()));

      const service = new WebSearchService({
        provider: 'brave',
        apiKey: 'brave-key',
        fetchFn: fetchMock,
      });
      const results = await service.search('India VIX');

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('India VIX drops to 14');
      expect(results[0].snippet).toBe('India VIX fell sharply indicating low volatility.');
    });

    it('sends X-Subscription-Token header', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleBraveResponse()));

      const service = new WebSearchService({
        provider: 'brave',
        apiKey: 'my-brave-key',
        fetchFn: fetchMock,
      });
      await service.search('test');

      const callArgs = fetchMock.mock.calls[0];
      expect(callArgs[1].headers['X-Subscription-Token']).toBe('my-brave-key');
    });
  });

  // ─── Graceful degradation ────────────────────────────────

  describe('graceful degradation', () => {
    it('returns empty array on network error', async () => {
      fetchMock.mockRejectedValueOnce(new Error('Network error'));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('test query');

      expect(results).toEqual([]);
    });

    it('returns empty array on HTTP error', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(null, { ok: false, status: 500 }));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('test query');

      expect(results).toEqual([]);
    });

    it('returns empty array for empty query', async () => {
      const service = new WebSearchService({ fetchFn: fetchMock });

      expect(await service.search('')).toEqual([]);
      expect(await service.search('   ')).toEqual([]);
      expect(await service.search(null)).toEqual([]);
      expect(await service.search(undefined)).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // ─── Database caching ────────────────────────────────────

  describe('database caching', () => {
    it('caches results in the database after a successful search', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));
      const db = createMockDb();

      const service = new WebSearchService({ fetchFn: fetchMock, db });
      await service.search('NIFTY news');

      // Verify something was stored
      expect(db._store.size).toBe(1);
    });

    it('returns cached results without making a fetch call', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));
      const db = createMockDb();

      const service = new WebSearchService({ fetchFn: fetchMock, db });

      // First call — fetches and caches
      const first = await service.search('NIFTY news');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Second call — should use cache
      const second = await service.search('NIFTY news');
      expect(fetchMock).toHaveBeenCalledTimes(1); // no additional fetch
      expect(second).toEqual(first);
    });

    it('fetches fresh results after cache expires', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));
      const db = createMockDb();

      // Use a very short TTL
      const service = new WebSearchService({ fetchFn: fetchMock, db, cacheTtlMs: 1 });

      await service.search('NIFTY news');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Wait for cache to expire
      await new Promise((r) => setTimeout(r, 10));

      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));
      await service.search('NIFTY news');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('works without a database (no caching)', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('test');

      expect(results.length).toBeGreaterThan(0);
    });
  });

  // ─── Query hashing ──────────────────────────────────────

  describe('query hashing', () => {
    it('produces consistent hashes for the same query', () => {
      const service = new WebSearchService({ fetchFn: fetchMock });
      const hash1 = service._hashQuery('NIFTY news');
      const hash2 = service._hashQuery('NIFTY news');
      expect(hash1).toBe(hash2);
    });

    it('is case-insensitive', () => {
      const service = new WebSearchService({ fetchFn: fetchMock });
      const hash1 = service._hashQuery('NIFTY NEWS');
      const hash2 = service._hashQuery('nifty news');
      expect(hash1).toBe(hash2);
    });

    it('produces different hashes for different queries', () => {
      const service = new WebSearchService({ fetchFn: fetchMock });
      const hash1 = service._hashQuery('NIFTY news');
      const hash2 = service._hashQuery('BANKNIFTY news');
      expect(hash1).not.toBe(hash2);
    });
  });

  // ─── Result shape ────────────────────────────────────────

  describe('result shape', () => {
    it('each result has title, url, snippet, publishedDate', async () => {
      fetchMock.mockResolvedValueOnce(mockResponse(sampleDuckDuckGoResponse()));

      const service = new WebSearchService({ fetchFn: fetchMock });
      const results = await service.search('test');

      for (const result of results) {
        expect(result).toHaveProperty('title');
        expect(result).toHaveProperty('url');
        expect(result).toHaveProperty('snippet');
        expect(result).toHaveProperty('publishedDate');
        expect(typeof result.title).toBe('string');
        expect(typeof result.url).toBe('string');
        expect(typeof result.snippet).toBe('string');
        expect(typeof result.publishedDate).toBe('string');
      }
    });
  });
});
