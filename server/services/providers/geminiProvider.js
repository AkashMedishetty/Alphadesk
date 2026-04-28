// Google Gemini LLM provider adapter
// Validates: Requirements 1.1, 1.4, 1.8

import { ProviderError } from '../../utils/errors.js';
import logger from '../../utils/logger.js';

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Map standard chat roles to Gemini roles.
 * Gemini uses 'user' and 'model' (not 'assistant').
 * System messages are handled separately via systemInstruction.
 */
function toGeminiRole(role) {
  if (role === 'assistant') return 'model';
  return 'user';
}

class GeminiProvider {
  /**
   * @param {string} apiKey - Google API key
   * @param {string} baseUrl - API base URL, defaults to https://generativelanguage.googleapis.com
   */
  constructor(apiKey, baseUrl = DEFAULT_BASE_URL) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.name = 'gemini';
  }

  /**
   * Send a chat completion request to Google Gemini.
   * @param {string} model - Model name (e.g. 'gemini-2.0-flash')
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} options - { timeout?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number } }>}
   */
  async chat(model, messages, options = {}) {
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const url = `${this.baseUrl}/v1beta/models/${model}:generateContent?key=${this.apiKey}`;
      logger.debug({ message: 'Gemini chat request', model });

      // Separate system messages from conversation messages
      const systemMessages = messages.filter((m) => m.role === 'system');
      const chatMessages = messages.filter((m) => m.role !== 'system');

      // Convert messages to Gemini format: { role, parts: [{ text }] }
      const contents = chatMessages.map((m) => ({
        role: toGeminiRole(m.role),
        parts: [{ text: m.content }],
      }));

      const body = { contents };

      // Pass system instruction if present
      if (systemMessages.length > 0) {
        body.systemInstruction = {
          parts: [{ text: systemMessages.map((m) => m.content).join('\n\n') }],
        };
      }

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new ProviderError('Gemini', `HTTP ${response.status}: ${text}`);
      }

      const data = await response.json();

      return {
        content: data.candidates?.[0]?.content?.parts?.[0]?.text ?? '',
        usage: {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
        },
      };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err.name === 'AbortError') {
        throw new ProviderError('Gemini', `Request timed out after ${timeout}ms`);
      }
      throw new ProviderError('Gemini', err.message);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Check if the Gemini API is reachable with the configured key.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);

      const response = await fetch(
        `${this.baseUrl}/v1beta/models?key=${this.apiKey}`,
        { signal: controller.signal }
      );

      clearTimeout(timer);
      return response.ok;
    } catch {
      return false;
    }
  }
}

export { GeminiProvider };
export default GeminiProvider;
