// Anthropic LLM provider adapter
// Validates: Requirements 1.1, 1.4, 1.8

import { ProviderError } from '../../utils/errors.js';
import logger from '../../utils/logger.js';

const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_TOKENS = 4096;

class AnthropicProvider {
  /**
   * @param {string} apiKey - Anthropic API key
   * @param {string} baseUrl - API base URL, defaults to https://api.anthropic.com
   */
  constructor(apiKey, baseUrl = DEFAULT_BASE_URL) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.name = 'anthropic';
  }

  /**
   * Send a chat completion request to Anthropic.
   * Anthropic requires system messages to be passed separately, not in the messages array.
   * @param {string} model - Model name (e.g. 'claude-sonnet-4-20250514')
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} options - { timeout?: number, maxTokens?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number } }>}
   */
  async chat(model, messages, options = {}) {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const url = `${this.baseUrl}/v1/messages`;
      logger.debug({ message: 'Anthropic chat request', model, url });

      // Separate system messages from user/assistant messages
      const systemMessages = messages.filter((m) => m.role === 'system');
      const chatMessages = messages.filter((m) => m.role !== 'system');

      const body = {
        model,
        messages: chatMessages,
        max_tokens: maxTokens,
      };

      // Anthropic accepts system as a top-level string parameter
      if (systemMessages.length > 0) {
        body.system = systemMessages.map((m) => m.content).join('\n\n');
      }

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ProviderError('Anthropic', `HTTP ${response.status}: ${text}`);
      }

      const data = await response.json();

      return {
        content: data.content?.[0]?.text ?? '',
        usage: {
          promptTokens: data.usage?.input_tokens ?? 0,
          completionTokens: data.usage?.output_tokens ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err.name === 'AbortError') {
        throw new ProviderError('Anthropic', `Request timed out after ${timeout}ms`);
      }
      throw new ProviderError('Anthropic', err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check if the Anthropic API is reachable with the configured key.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    try {
      // Anthropic doesn't have a lightweight health endpoint, so we send a minimal request
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);

      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        }),
        signal: controller.signal,
      });

      clearTimeout(timer);
      // A 200 or 400 (bad request) means the API is reachable; only network errors mean unavailable
      return response.status !== 401 && response.status !== 403;
    } catch {
      return false;
    }
  }
}

export { AnthropicProvider };
export default AnthropicProvider;
