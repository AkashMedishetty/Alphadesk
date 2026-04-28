import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebScraperService } from '../../services/webScraper.js';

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

function mockFetchResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    text: async () => body,
  };
}

function sampleArticlePage() {
  return `
    <!DOCTYPE html>
    <html>
    <head><title>NIFTY Market Analysis - MoneyControl</title></head>
    <body>
      <nav class="navbar">
        <a href="/">Home</a>
        <a href="/markets">Markets</a>
      </nav>
      <header id="header">
        <div class="logo">MoneyControl</div>
      </header>
      <article>
        <h1>NIFTY 50 Surges Past 23000</h1>
        <p>The NIFTY 50 index surged past the 23000 mark today, driven by strong FII inflows and positive global cues.</p>
        <p>Bank NIFTY also showed strength, gaining 1.5% to close at 48500.</p>
      </article>
      <aside class="sidebar">
        <div class="ad">Advertisement</div>
        <div>Related articles</div>
      </aside>
      <footer class="footer">
        <p>Copyright 2025 MoneyControl</p>
      </footer>
      <script>console.log('tracking');</script>
      <style>.hidden { display: none; }</style>
    </body>
    </html>
  `;
}

function samplePageWithMainRole() {
  return `
    <!DOCTYPE html>
    <html>
    <head><title>Market News</title></head>
    <body>
      <nav>Navigation links</nav>
      <div role="main">
        <h1>Breaking: RBI Holds Rates Steady</h1>
        <p>The Reserve Bank of India kept the repo rate unchanged at 6.5%.</p>
      </div>
      <footer>Footer content</footer>
    </body>
    </html>
  `;
}

function sampleMinimalPage() {
  return `
    <!DOCTYPE html>
    <html>
    <head><title>Simple Page</title></head>
    <body>
      <p>This is a simple page with no article or main element.</p>
      <p>It has some basic content.</p>
    </body>
    </html>
  `;
}

// ─── Tests ───────────────────────────────────────────────────

describe('WebScraperService', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ─── Basic scraping ──────────────────────────────────────

  describe('scrape()', () => {
    it('extracts title and main content from an article page', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(sampleArticlePage()));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com/article');

      expect(result.title).toBe('NIFTY Market Analysis - MoneyControl');
      expect(result.text).toContain('NIFTY 50 Surges Past 23000');
      expect(result.text).toContain('strong FII inflows');
      expect(result.text).toContain('Bank NIFTY also showed strength');
    });

    it('strips navigation, ads, footer, scripts, and styles', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(sampleArticlePage()));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com/article');

      expect(result.text).not.toContain('Home');
      expect(result.text).not.toContain('Markets');
      expect(result.text).not.toContain('Advertisement');
      expect(result.text).not.toContain('Copyright 2025');
      expect(result.text).not.toContain('tracking');
      expect(result.text).not.toContain('.hidden');
    });

    it('uses role="main" element when available', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(samplePageWithMainRole()));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com/news');

      expect(result.title).toBe('Market News');
      expect(result.text).toContain('RBI Holds Rates Steady');
      expect(result.text).toContain('repo rate unchanged');
      expect(result.text).not.toContain('Navigation links');
      expect(result.text).not.toContain('Footer content');
    });

    it('falls back to body when no main content area found', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(sampleMinimalPage()));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com/simple');

      expect(result.title).toBe('Simple Page');
      expect(result.text).toContain('simple page with no article');
      expect(result.text).toContain('basic content');
    });
  });

  // ─── Title extraction ────────────────────────────────────

  describe('title extraction', () => {
    it('extracts title from <title> tag', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        '<html><head><title>My Title</title></head><body><p>Content</p></body></html>'
      ));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result.title).toBe('My Title');
    });

    it('falls back to h1 when no title tag', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        '<html><head></head><body><h1>Heading Title</h1><p>Content</p></body></html>'
      ));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result.title).toBe('Heading Title');
    });

    it('returns empty title when neither title nor h1 exists', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        '<html><head></head><body><p>Just content</p></body></html>'
      ));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result.title).toBe('');
    });
  });

  // ─── Content truncation ──────────────────────────────────

  describe('content truncation', () => {
    it('truncates content exceeding maxContentLength', async () => {
      const longContent = 'A'.repeat(200);
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        `<html><head><title>Long</title></head><body><article><p>${longContent}</p></article></body></html>`
      ));

      const service = new WebScraperService({ fetchFn: fetchMock, maxContentLength: 100 });
      const result = await service.scrape('https://example.com');

      expect(result.text.length).toBeLessThanOrEqual(102); // 100 + '…'
      expect(result.text.endsWith('…')).toBe(true);
    });
  });

  // ─── Graceful degradation ────────────────────────────────

  describe('graceful degradation', () => {
    it('returns empty result on network error', async () => {
      fetchMock.mockRejectedValueOnce(new Error('Network error'));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result).toEqual({ text: '', title: '' });
    });

    it('returns empty result on HTTP error', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse('', { ok: false, status: 404 }));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com/missing');

      expect(result).toEqual({ text: '', title: '' });
    });

    it('returns empty result for null/undefined URL', async () => {
      const service = new WebScraperService({ fetchFn: fetchMock });

      expect(await service.scrape(null)).toEqual({ text: '', title: '' });
      expect(await service.scrape(undefined)).toEqual({ text: '', title: '' });
      expect(await service.scrape('')).toEqual({ text: '', title: '' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns empty result for empty HTML', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(''));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result.text).toBe('');
    });
  });

  // ─── Text cleaning ──────────────────────────────────────

  describe('text cleaning', () => {
    it('collapses excessive whitespace', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        '<html><head><title>Test</title></head><body><article><p>Hello    world</p></article></body></html>'
      ));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(result.text).not.toContain('    ');
      expect(result.text).toContain('Hello world');
    });

    it('removes blank lines', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(
        '<html><head><title>Test</title></head><body><article><p>Line 1</p><br><br><br><br><p>Line 2</p></article></body></html>'
      ));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      // Should not have more than 2 consecutive newlines
      expect(result.text).not.toMatch(/\n{3,}/);
    });
  });

  // ─── Result shape ────────────────────────────────────────

  describe('result shape', () => {
    it('always returns { text: string, title: string }', async () => {
      fetchMock.mockResolvedValueOnce(mockFetchResponse(sampleArticlePage()));

      const service = new WebScraperService({ fetchFn: fetchMock });
      const result = await service.scrape('https://example.com');

      expect(typeof result.text).toBe('string');
      expect(typeof result.title).toBe('string');
    });
  });
});
