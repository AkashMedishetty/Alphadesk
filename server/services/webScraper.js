// Web Scraper Service — HTML parsing with cheerio, extracts main content text
// Validates: Requirements 2.3

import * as cheerio from 'cheerio';
import logger from '../utils/logger.js';

/** Maximum content length to return (characters). */
const MAX_CONTENT_LENGTH = 50_000;

/** Default request timeout in milliseconds. */
const DEFAULT_TIMEOUT_MS = 15_000;

/** Elements to remove before extracting text. */
const STRIP_SELECTORS = [
  'script',
  'style',
  'noscript',
  'iframe',
  'svg',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="complementary"]',
  '[role="contentinfo"]',
  '.nav',
  '.navbar',
  '.sidebar',
  '.footer',
  '.header',
  '.menu',
  '.ad',
  '.ads',
  '.advertisement',
  '.social-share',
  '.cookie-banner',
  '.popup',
  '.modal',
  '.comments',
  '#comments',
  '#sidebar',
  '#footer',
  '#header',
  '#nav',
  '#menu',
];

/** Selectors to try for main content, in priority order. */
const CONTENT_SELECTORS = [
  'article',
  '[role="main"]',
  'main',
  '.post-content',
  '.article-content',
  '.entry-content',
  '.content',
  '#content',
  '.post',
  '.article',
  '.story-body',
];

/**
 * WebScraperService fetches a URL and extracts the main text content
 * using cheerio for HTML parsing.
 *
 * - Strips navigation, ads, scripts, styles, and other non-content elements
 * - Attempts to find the main content area before falling back to <body>
 * - Returns extracted text and page title
 * - Graceful degradation: logs errors and returns empty result on failure
 */
class WebScraperService {
  /**
   * @param {Object} [options]
   * @param {Function} [options.fetchFn] - Custom fetch (for testing)
   * @param {number} [options.timeoutMs] - Request timeout in ms
   * @param {number} [options.maxContentLength] - Max chars to return
   */
  constructor(options = {}) {
    this._fetch = options.fetchFn ?? globalThis.fetch;
    this._timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this._maxContentLength = options.maxContentLength ?? MAX_CONTENT_LENGTH;
  }

  /**
   * Scrape a URL and extract the main text content.
   *
   * @param {string} url - URL to scrape
   * @returns {Promise<{ text: string, title: string }>}
   */
  async scrape(url) {
    if (!url || typeof url !== 'string') {
      return { text: '', title: '' };
    }

    try {
      const html = await this._fetchHtml(url);
      const result = this._extractContent(html);
      logger.info({ message: 'Web scrape completed', url, titleLength: result.title.length, textLength: result.text.length });
      return result;
    } catch (err) {
      logger.error({ message: 'Web scrape failed', url, error: err.message });
      return { text: '', title: '' };
    }
  }

  /**
   * Fetch the HTML content of a URL.
   * @param {string} url
   * @returns {Promise<string>}
   */
  async _fetchHtml(url) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this._timeoutMs);

    try {
      const res = await this._fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AlphaDesk/1.0; +https://alphadesk.local)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
        },
        signal: controller.signal,
        redirect: 'follow',
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      // Read response as text
      const text = typeof res.text === 'function' ? await res.text() : String(res);
      return text;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Extract main content text and title from HTML using cheerio.
   * @param {string} html
   * @returns {{ text: string, title: string }}
   */
  _extractContent(html) {
    if (!html || typeof html !== 'string') {
      return { text: '', title: '' };
    }

    const $ = cheerio.load(html);

    // Extract title
    const title = $('title').first().text().trim()
      || $('h1').first().text().trim()
      || '';

    // Remove non-content elements
    for (const selector of STRIP_SELECTORS) {
      $(selector).remove();
    }

    // Try to find the main content area
    let contentEl = null;
    for (const selector of CONTENT_SELECTORS) {
      const el = $(selector).first();
      if (el.length > 0) {
        contentEl = el;
        break;
      }
    }

    // Fall back to body if no main content area found
    if (!contentEl) {
      contentEl = $('body');
    }

    // Extract and clean text
    let text = '';
    if (contentEl && contentEl.length > 0) {
      text = this._cleanText(contentEl.text());
    }

    // Truncate if too long
    if (text.length > this._maxContentLength) {
      text = text.slice(0, this._maxContentLength) + '…';
    }

    return { text, title };
  }

  /**
   * Clean extracted text: collapse whitespace, remove excessive blank lines.
   * @param {string} raw
   * @returns {string}
   */
  _cleanText(raw) {
    return raw
      // Replace tabs and multiple spaces with a single space
      .replace(/[ \t]+/g, ' ')
      // Collapse multiple newlines into at most two
      .replace(/\n{3,}/g, '\n\n')
      // Trim each line
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n')
      .trim();
  }
}

export { WebScraperService, STRIP_SELECTORS, CONTENT_SELECTORS };
export default WebScraperService;
