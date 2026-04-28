// Multi-provider LLM routing with per-agent configuration and fallback
// Validates: Requirements 1.2, 1.3, 17.1

import { OllamaProvider } from './providers/ollamaProvider.js';
import { OpenAIProvider } from './providers/openaiProvider.js';
import { AnthropicProvider } from './providers/anthropicProvider.js';
import { GeminiProvider } from './providers/geminiProvider.js';
import { ProviderError } from '../utils/errors.js';
import logger from '../utils/logger.js';

const DEFAULT_TIMEOUT_MS = 60_000;

/** Default config: all agents use Ollama with 'mistral' model, no fallback. */
const DEFAULT_AGENT_CONFIG = {
  provider: 'ollama',
  model: 'mistral',
  fallbackProvider: null,
  fallbackModel: null,
};

/**
 * ProviderRouter routes chat requests to the configured LLM provider per agent,
 * with automatic fallback on failure or timeout.
 *
 * Config shape (per agent):
 *   { provider: 'ollama'|'openai'|'anthropic'|'gemini', model: string, fallbackProvider: string|null, fallbackModel: string|null }
 *
 * Provider instances are created lazily and cached for reuse.
 */
class ProviderRouter {
  /**
   * @param {Object} config - Per-agent provider configuration
   *   { [agentId]: { provider, model, fallbackProvider?, fallbackModel? } }
   * @param {Object} [deps] - Optional dependency overrides (for testing)
   * @param {Object} [deps.settingsRepo] - Settings repository for loading config from DB
   * @param {Object} [deps.env] - Environment variables override
   */
  constructor(config = {}, deps = {}) {
    this.config = config;
    this.settingsRepo = deps.settingsRepo || null;
    this.env = deps.env || process.env;

    /** @type {Map<string, Object>} Cached provider instances keyed by provider name */
    this._providerCache = new Map();
  }

  /**
   * Load provider configuration from the database via settingsRepo.
   * Merges DB config over any config passed to the constructor.
   * @param {number} userId - User ID to load settings for
   */
  async loadConfigFromDb(userId) {
    if (!this.settingsRepo) {
      logger.warn({ message: 'No settingsRepo provided, skipping DB config load' });
      return;
    }

    try {
      const settings = this.settingsRepo.getAllForUser(userId);
      for (const setting of settings) {
        if (setting.key.startsWith('provider_')) {
          const agentId = setting.key.replace('provider_', '');
          this.config[agentId] = { ...DEFAULT_AGENT_CONFIG, ...setting.value };
        }
      }
      logger.info({ message: 'Loaded provider config from DB', agentCount: Object.keys(this.config).length });
    } catch (err) {
      logger.warn({ message: 'Failed to load provider config from DB, using defaults', error: err.message });
    }
  }

  /**
   * Get the configuration for a specific agent, falling back to defaults.
   * @param {string} agentId
   * @returns {{ provider: string, model: string, fallbackProvider: string|null, fallbackModel: string|null }}
   */
  getAgentConfig(agentId) {
    return { ...DEFAULT_AGENT_CONFIG, ...(this.config[agentId] || {}) };
  }

  /**
   * Create or retrieve a cached provider instance.
   * @param {string} providerName - 'ollama'|'openai'|'anthropic'|'gemini'
   * @returns {Object} Provider instance with a chat() method
   */
  getProvider(providerName) {
    if (this._providerCache.has(providerName)) {
      return this._providerCache.get(providerName);
    }

    const provider = this._createProvider(providerName);
    this._providerCache.set(providerName, provider);
    return provider;
  }

  /**
   * Create a new provider instance based on the provider name.
   * @param {string} providerName
   * @returns {Object}
   * @private
   */
  _createProvider(providerName) {
    switch (providerName) {
      case 'ollama': {
        const baseUrl = this.env.OLLAMA_URL || 'http://localhost:11434';
        return new OllamaProvider(null, baseUrl);
      }
      case 'openai': {
        const apiKey = this.env.OPENAI_API_KEY;
        if (!apiKey) {
          throw new ProviderError('OpenAI', 'OPENAI_API_KEY environment variable is not set');
        }
        return new OpenAIProvider(apiKey);
      }
      case 'anthropic': {
        const apiKey = this.env.ANTHROPIC_API_KEY;
        if (!apiKey) {
          throw new ProviderError('Anthropic', 'ANTHROPIC_API_KEY environment variable is not set');
        }
        return new AnthropicProvider(apiKey);
      }
      case 'gemini': {
        const apiKey = this.env.GEMINI_API_KEY;
        if (!apiKey) {
          throw new ProviderError('Gemini', 'GEMINI_API_KEY environment variable is not set');
        }
        return new GeminiProvider(apiKey);
      }
      default:
        throw new ProviderError(providerName, `Unknown provider: ${providerName}`);
    }
  }

  /**
   * Send a chat completion request for a specific agent.
   * Routes to the agent's configured primary provider. On failure, tries the fallback.
   *
   * @param {string} agentId - The agent making the request
   * @param {Array<{role: string, content: string}>} messages - Chat messages
   * @param {Object} [options] - { timeout?: number }
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number }, provider: string, model: string }>}
   */
  async chat(agentId, messages, options = {}) {
    const agentConfig = this.getAgentConfig(agentId);
    const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;

    // Try primary provider
    try {
      const result = await this._callProvider(
        agentConfig.provider,
        agentConfig.model,
        messages,
        { ...options, timeout }
      );
      return result;
    } catch (primaryError) {
      logger.warn({
        message: 'Primary provider failed',
        agentId,
        provider: agentConfig.provider,
        model: agentConfig.model,
        error: primaryError.message,
      });

      // Try fallback if configured
      if (agentConfig.fallbackProvider) {
        try {
          logger.info({
            message: 'Attempting fallback provider',
            agentId,
            fallbackProvider: agentConfig.fallbackProvider,
            fallbackModel: agentConfig.fallbackModel,
          });

          const result = await this._callProvider(
            agentConfig.fallbackProvider,
            agentConfig.fallbackModel || agentConfig.model,
            messages,
            { ...options, timeout }
          );
          return result;
        } catch (fallbackError) {
          logger.error({
            message: 'Fallback provider also failed',
            agentId,
            fallbackProvider: agentConfig.fallbackProvider,
            error: fallbackError.message,
          });

          throw new ProviderError(
            agentConfig.fallbackProvider,
            `Both primary (${agentConfig.provider}) and fallback (${agentConfig.fallbackProvider}) providers failed for agent ${agentId}. ` +
            `Primary: ${primaryError.message}. Fallback: ${fallbackError.message}`
          );
        }
      }

      // No fallback configured — re-throw the primary error
      throw primaryError;
    }
  }

  /**
   * Call a specific provider with the given model and messages.
   * Wraps the provider response with provider/model metadata for traceability.
   *
   * @param {string} providerName
   * @param {string} model
   * @param {Array<{role: string, content: string}>} messages
   * @param {Object} options
   * @returns {Promise<{ content: string, usage: { promptTokens: number, completionTokens: number }, provider: string, model: string }>}
   * @private
   */
  async _callProvider(providerName, model, messages, options) {
    const provider = this.getProvider(providerName);
    const result = await provider.chat(model, messages, options);

    return {
      content: result.content,
      usage: {
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
      },
      provider: providerName,
      model,
    };
  }
}

export { ProviderRouter, DEFAULT_AGENT_CONFIG };
export default ProviderRouter;
