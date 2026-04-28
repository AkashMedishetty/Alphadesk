// Ollama LLM provider adapter
// Validates: Requirements 1.1, 1.4, 1.8

import { ProviderError } from '../../utils/errors.js';
import logger from '../../utils/logger.js';

const DEFAULT_BASE_URL = 'http://localhost:11434';
const DEFAULT_TIMEOUT_MS = 60_000;

class OllamaProvider {
  /**
   * @param {string|null} apiKey - Not used for Ollama (local), kept for interface consistency
   * @param {string} baseUrl - Ollama server URL, defaults to http://localhost:11434
   */
  constructor(apiKey = null, baseUrl = DEFAULT_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.name = 'ollama';
  }

  /**
   * Send a chat completion request to Ollama.
   * @param {string} model - Model name (e.g. 'llama3')
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} options - { timeout?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number } }>}
   */
  async chat(model, messages, options = {}) {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const url = `${this.baseUrl}/api/chat`;
      logger.debug({ message: 'Ollama chat request', model, url });

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ProviderError('Ollama', `HTTP ${response.status}: ${text}`);
      }

      const data = await response.json();

      return {
        content: data.message?.content ?? '',
        usage: {
          promptTokens: data.prompt_eval_count ?? 0,
          completionTokens: data.eval_count ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err.name === 'AbortError') {
        throw new ProviderError('Ollama', `Request timed out after ${timeout}ms`);
      }
      throw new ProviderError('Ollama', err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check if the Ollama server is reachable.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);

      const response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: controller.signal,
      });

      clearTimeout(timer);
      return response.ok;
    } catch {
      return false;
    }
  }
}

export { OllamaProvider };
export default OllamaProvider;
