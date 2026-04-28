// OpenAI LLM provider adapter
// Validates: Requirements 1.1, 1.4, 1.8

import { ProviderError } from '../../utils/errors.js';
import logger from '../../utils/logger.js';

const DEFAULT_BASE_URL = 'https://api.openai.com';
const DEFAULT_TIMEOUT_MS = 60_000;

class OpenAIProvider {
  /**
   * @param {string} apiKey - OpenAI API key
   * @param {string} baseUrl - API base URL, defaults to https://api.openai.com
   */
  constructor(apiKey, baseUrl = DEFAULT_BASE_URL) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.name = 'openai';
  }

  /**
   * Send a chat completion request to OpenAI.
   * @param {string} model - Model name (e.g. 'gpt-4o')
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} options - { timeout?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number } }>}
   */
  async chat(model, messages, options = {}) {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const url = `${this.baseUrl}/v1/chat/completions`;
      logger.debug({ message: 'OpenAI chat request', model, url });

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ model, messages }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ProviderError('OpenAI', `HTTP ${response.status}: ${text}`);
      }

      const data = await response.json();

      return {
        content: data.choices?.[0]?.message?.content ?? '',
        usage: {
          promptTokens: data.usage?.prompt_tokens ?? 0,
          completionTokens: data.usage?.completion_tokens ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err.name === 'AbortError') {
        throw new ProviderError('OpenAI', `Request timed out after ${timeout}ms`);
      }
      throw new ProviderError('OpenAI', err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check if the OpenAI API is reachable with the configured key.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);

      const response = await fetch(`${this.baseUrl}/v1/models`, {
        headers: { 'Authorization': `Bearer ${this.apiKey}` },
        signal: controller.signal,
      });

      clearTimeout(timer);
      return response.ok;
    } catch {
      return false;
    }
  }
}

export { OpenAIProvider };
export default OpenAIProvider;
