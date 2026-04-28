import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ProviderRouter, DEFAULT_AGENT_CONFIG } from '../../services/providerRouter.js';
import { ProviderError } from '../../utils/errors.js';

// ── Mock provider factory ────────────────────────────────────────────────────

function createMockProvider(name, chatResult) {
  return {
    name,
    chat: vi.fn().mockResolvedValue(chatResult ?? {
      content: `Response from ${name}`,
      usage: { promptTokens: 10, completionTokens: 5 },
    }),
    isAvailable: vi.fn().mockResolvedValue(true),
  };
}

const MESSAGES = [
  { role: 'system', content: 'You are a helpful assistant.' },
  { role: 'user', content: 'Hello' },
];

// ── Constructor and config ───────────────────────────────────────────────────

describe('ProviderRouter', () => {
  let router;

  beforeEach(() => {
    router = new ProviderRouter({}, { env: { OLLAMA_URL: 'http://localhost:11434' } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('constructor and configuration', () => {
    it('creates with empty config', () => {
      const r = new ProviderRouter();
      expect(r.config).toEqual({});
    });

    it('stores provided config', () => {
      const config = {
        agent1: { provider: 'openai', model: 'gpt-4o', fallbackProvider: 'ollama', fallbackModel: 'mistral' },
      };
      const r = new ProviderRouter(config);
      expect(r.config).toBe(config);
    });

    it('getAgentConfig returns agent-specific config when present', () => {
      const config = {
        agent1: { provider: 'openai', model: 'gpt-4o', fallbackProvider: 'ollama', fallbackModel: 'mistral' },
      };
      const r = new ProviderRouter(config);
      const agentConfig = r.getAgentConfig('agent1');
      expect(agentConfig.provider).toBe('openai');
      expect(agentConfig.model).toBe('gpt-4o');
      expect(agentConfig.fallbackProvider).toBe('ollama');
      expect(agentConfig.fallbackModel).toBe('mistral');
    });

    it('getAgentConfig returns defaults for unknown agent', () => {
      const r = new ProviderRouter({});
      const agentConfig = r.getAgentConfig('unknown-agent');
      expect(agentConfig).toEqual(DEFAULT_AGENT_CONFIG);
      expect(agentConfig.provider).toBe('ollama');
      expect(agentConfig.model).toBe('mistral');
      expect(agentConfig.fallbackProvider).toBeNull();
      expect(agentConfig.fallbackModel).toBeNull();
    });
  });

  // ── Provider creation and caching ──────────────────────────────────────────

  describe('provider creation and caching', () => {
    it('creates an Ollama provider with OLLAMA_URL from env', () => {
      const r = new ProviderRouter({}, { env: { OLLAMA_URL: 'http://custom:1234' } });
      const provider = r.getProvider('ollama');
      expect(provider.name).toBe('ollama');
      expect(provider.baseUrl).toBe('http://custom:1234');
    });

    it('creates an Ollama provider with default URL when OLLAMA_URL not set', () => {
      const r = new ProviderRouter({}, { env: {} });
      const provider = r.getProvider('ollama');
      expect(provider.baseUrl).toBe('http://localhost:11434');
    });

    it('creates an OpenAI provider with API key from env', () => {
      const r = new ProviderRouter({}, { env: { OPENAI_API_KEY: 'sk-test' } });
      const provider = r.getProvider('openai');
      expect(provider.name).toBe('openai');
      expect(provider.apiKey).toBe('sk-test');
    });

    it('throws ProviderError when OPENAI_API_KEY is missing', () => {
      const r = new ProviderRouter({}, { env: {} });
      expect(() => r.getProvider('openai')).toThrow(ProviderError);
      expect(() => r.getProvider('openai')).toThrow(/OPENAI_API_KEY/);
    });

    it('creates an Anthropic provider with API key from env', () => {
      const r = new ProviderRouter({}, { env: { ANTHROPIC_API_KEY: 'sk-ant-test' } });
      const provider = r.getProvider('anthropic');
      expect(provider.name).toBe('anthropic');
      expect(provider.apiKey).toBe('sk-ant-test');
    });

    it('throws ProviderError when ANTHROPIC_API_KEY is missing', () => {
      const r = new ProviderRouter({}, { env: {} });
      expect(() => r.getProvider('anthropic')).toThrow(ProviderError);
      expect(() => r.getProvider('anthropic')).toThrow(/ANTHROPIC_API_KEY/);
    });

    it('creates a Gemini provider with API key from env', () => {
      const r = new ProviderRouter({}, { env: { GEMINI_API_KEY: 'gem-test' } });
      const provider = r.getProvider('gemini');
      expect(provider.name).toBe('gemini');
      expect(provider.apiKey).toBe('gem-test');
    });

    it('throws ProviderError when GEMINI_API_KEY is missing', () => {
      const r = new ProviderRouter({}, { env: {} });
      expect(() => r.getProvider('gemini')).toThrow(ProviderError);
      expect(() => r.getProvider('gemini')).toThrow(/GEMINI_API_KEY/);
    });

    it('throws ProviderError for unknown provider name', () => {
      const r = new ProviderRouter({}, { env: {} });
      expect(() => r.getProvider('unknown')).toThrow(ProviderError);
      expect(() => r.getProvider('unknown')).toThrow(/Unknown provider/);
    });

    it('caches provider instances (same object returned on second call)', () => {
      const r = new ProviderRouter({}, { env: { OLLAMA_URL: 'http://localhost:11434' } });
      const first = r.getProvider('ollama');
      const second = r.getProvider('ollama');
      expect(first).toBe(second);
    });
  });

  // ── Chat routing ───────────────────────────────────────────────────────────

  describe('chat routing', () => {
    it('routes to the configured primary provider for the agent', async () => {
      const mockOllama = createMockProvider('ollama');
      const config = { agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: null, fallbackModel: null } };
      const r = new ProviderRouter(config, { env: {} });
      // Inject mock provider into cache
      r._providerCache.set('ollama', mockOllama);

      const result = await r.chat('agent1', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledOnce();
      expect(mockOllama.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.objectContaining({ timeout: 60_000 }));
      expect(result.content).toBe('Response from ollama');
      expect(result.provider).toBe('ollama');
      expect(result.model).toBe('mistral');
    });

    it('routes different agents to different providers', async () => {
      const mockOllama = createMockProvider('ollama');
      const mockOpenai = createMockProvider('openai');

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: null, fallbackModel: null },
        agent2: { provider: 'openai', model: 'gpt-4o', fallbackProvider: null, fallbackModel: null },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      await r.chat('agent1', MESSAGES);
      await r.chat('agent2', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.any(Object));
      expect(mockOpenai.chat).toHaveBeenCalledWith('gpt-4o', MESSAGES, expect.any(Object));
    });

    it('uses default config (ollama/mistral) for unconfigured agents', async () => {
      const mockOllama = createMockProvider('ollama');
      const r = new ProviderRouter({}, { env: {} });
      r._providerCache.set('ollama', mockOllama);

      const result = await r.chat('unconfigured-agent', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.any(Object));
      expect(result.provider).toBe('ollama');
      expect(result.model).toBe('mistral');
    });

    it('includes provider and model in the response for traceability', async () => {
      const mockOpenai = createMockProvider('openai', {
        content: 'Hello from OpenAI',
        usage: { promptTokens: 20, completionTokens: 10 },
      });

      const config = { agent1: { provider: 'openai', model: 'gpt-4o', fallbackProvider: null, fallbackModel: null } };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('openai', mockOpenai);

      const result = await r.chat('agent1', MESSAGES);

      expect(result).toEqual({
        content: 'Hello from OpenAI',
        usage: { promptTokens: 20, completionTokens: 10 },
        provider: 'openai',
        model: 'gpt-4o',
      });
    });

    it('passes custom timeout option to the provider', async () => {
      const mockOllama = createMockProvider('ollama');
      const r = new ProviderRouter({}, { env: {} });
      r._providerCache.set('ollama', mockOllama);

      await r.chat('agent1', MESSAGES, { timeout: 30_000 });

      expect(mockOllama.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.objectContaining({ timeout: 30_000 }));
    });

    it('uses 60s default timeout when none specified', async () => {
      const mockOllama = createMockProvider('ollama');
      const r = new ProviderRouter({}, { env: {} });
      r._providerCache.set('ollama', mockOllama);

      await r.chat('agent1', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.objectContaining({ timeout: 60_000 }));
    });
  });

  // ── Fallback logic ─────────────────────────────────────────────────────────

  describe('fallback logic', () => {
    it('falls back to configured fallback provider when primary fails', async () => {
      const mockOllama = createMockProvider('ollama');
      mockOllama.chat.mockRejectedValue(new ProviderError('Ollama', 'Connection refused'));

      const mockOpenai = createMockProvider('openai', {
        content: 'Fallback response',
        usage: { promptTokens: 15, completionTokens: 8 },
      });

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: 'openai', fallbackModel: 'gpt-4o' },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      const result = await r.chat('agent1', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledOnce();
      expect(mockOpenai.chat).toHaveBeenCalledOnce();
      expect(mockOpenai.chat).toHaveBeenCalledWith('gpt-4o', MESSAGES, expect.any(Object));
      expect(result.content).toBe('Fallback response');
      expect(result.provider).toBe('openai');
      expect(result.model).toBe('gpt-4o');
    });

    it('uses primary model name when fallbackModel is not set', async () => {
      const mockOllama = createMockProvider('ollama');
      mockOllama.chat.mockRejectedValue(new ProviderError('Ollama', 'Connection refused'));

      const mockOpenai = createMockProvider('openai');

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: 'openai', fallbackModel: null },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      await r.chat('agent1', MESSAGES);

      // Should use the primary model name since fallbackModel is null
      expect(mockOpenai.chat).toHaveBeenCalledWith('mistral', MESSAGES, expect.any(Object));
    });

    it('throws when both primary and fallback fail', async () => {
      const mockOllama = createMockProvider('ollama');
      mockOllama.chat.mockRejectedValue(new ProviderError('Ollama', 'Connection refused'));

      const mockOpenai = createMockProvider('openai');
      mockOpenai.chat.mockRejectedValue(new ProviderError('OpenAI', 'Rate limited'));

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: 'openai', fallbackModel: 'gpt-4o' },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      await expect(r.chat('agent1', MESSAGES)).rejects.toThrow(ProviderError);
      await expect(r.chat('agent1', MESSAGES)).rejects.toThrow(/Both primary.*and fallback.*failed/);
    });

    it('throws primary error when no fallback is configured', async () => {
      const mockOllama = createMockProvider('ollama');
      mockOllama.chat.mockRejectedValue(new ProviderError('Ollama', 'Connection refused'));

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: null, fallbackModel: null },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);

      await expect(r.chat('agent1', MESSAGES)).rejects.toThrow(ProviderError);
      await expect(r.chat('agent1', MESSAGES)).rejects.toThrow(/Connection refused/);
    });

    it('does not call fallback when primary succeeds', async () => {
      const mockOllama = createMockProvider('ollama');
      const mockOpenai = createMockProvider('openai');

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: 'openai', fallbackModel: 'gpt-4o' },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      await r.chat('agent1', MESSAGES);

      expect(mockOllama.chat).toHaveBeenCalledOnce();
      expect(mockOpenai.chat).not.toHaveBeenCalled();
    });

    it('handles timeout errors and falls back', async () => {
      const mockOllama = createMockProvider('ollama');
      mockOllama.chat.mockRejectedValue(new ProviderError('Ollama', 'Request timed out after 60000ms'));

      const mockOpenai = createMockProvider('openai', {
        content: 'Fallback after timeout',
        usage: { promptTokens: 5, completionTokens: 3 },
      });

      const config = {
        agent1: { provider: 'ollama', model: 'mistral', fallbackProvider: 'openai', fallbackModel: 'gpt-4o' },
      };
      const r = new ProviderRouter(config, { env: {} });
      r._providerCache.set('ollama', mockOllama);
      r._providerCache.set('openai', mockOpenai);

      const result = await r.chat('agent1', MESSAGES);

      expect(result.content).toBe('Fallback after timeout');
      expect(result.provider).toBe('openai');
    });
  });

  // ── DB config loading ──────────────────────────────────────────────────────

  describe('loadConfigFromDb', () => {
    it('loads provider config from settingsRepo', async () => {
      const mockSettingsRepo = {
        getAllForUser: vi.fn().mockReturnValue([
          { key: 'provider_agent1', value: { provider: 'openai', model: 'gpt-4o', fallbackProvider: 'ollama', fallbackModel: 'mistral' } },
          { key: 'provider_agent2', value: { provider: 'anthropic', model: 'claude-sonnet-4-20250514' } },
          { key: 'other_setting', value: 'ignored' },
        ]),
      };

      const r = new ProviderRouter({}, { settingsRepo: mockSettingsRepo, env: {} });
      await r.loadConfigFromDb(1);

      expect(mockSettingsRepo.getAllForUser).toHaveBeenCalledWith(1);
      expect(r.config.agent1.provider).toBe('openai');
      expect(r.config.agent1.model).toBe('gpt-4o');
      expect(r.config.agent2.provider).toBe('anthropic');
      // Non-provider settings should not be in config
      expect(r.config.other_setting).toBeUndefined();
    });

    it('merges DB config with defaults', async () => {
      const mockSettingsRepo = {
        getAllForUser: vi.fn().mockReturnValue([
          { key: 'provider_agent1', value: { provider: 'gemini', model: 'gemini-2.0-flash' } },
        ]),
      };

      const r = new ProviderRouter({}, { settingsRepo: mockSettingsRepo, env: {} });
      await r.loadConfigFromDb(1);

      const agentConfig = r.getAgentConfig('agent1');
      expect(agentConfig.provider).toBe('gemini');
      expect(agentConfig.model).toBe('gemini-2.0-flash');
      // Defaults should fill in missing fields
      expect(agentConfig.fallbackProvider).toBeNull();
      expect(agentConfig.fallbackModel).toBeNull();
    });

    it('handles settingsRepo errors gracefully', async () => {
      const mockSettingsRepo = {
        getAllForUser: vi.fn().mockImplementation(() => {
          throw new Error('DB connection failed');
        }),
      };

      const r = new ProviderRouter({}, { settingsRepo: mockSettingsRepo, env: {} });
      // Should not throw
      await r.loadConfigFromDb(1);

      // Config should remain empty (defaults used)
      expect(r.getAgentConfig('agent1')).toEqual(DEFAULT_AGENT_CONFIG);
    });

    it('skips DB load when no settingsRepo is provided', async () => {
      const r = new ProviderRouter({}, { env: {} });
      // Should not throw
      await r.loadConfigFromDb(1);
      expect(r.getAgentConfig('agent1')).toEqual(DEFAULT_AGENT_CONFIG);
    });
  });
});
