import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ProviderError } from '../../utils/errors.js';
import { OllamaProvider } from '../../services/providers/ollamaProvider.js';
import { OpenAIProvider } from '../../services/providers/openaiProvider.js';
import { AnthropicProvider } from '../../services/providers/anthropicProvider.js';
import { GeminiProvider } from '../../services/providers/geminiProvider.js';

// ── helpers ──────────────────────────────────────────────────────────────────

/** Build a fake Response object returned by fetch. */
function fakeResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

const MESSAGES = [
  { role: 'system', content: 'You are a helpful assistant.' },
  { role: 'user', content: 'Hello' },
];

// ── Ollama ───────────────────────────────────────────────────────────────────

describe('OllamaProvider', () => {
  let provider;

  beforeEach(() => {
    provider = new OllamaProvider(null, 'http://localhost:11434');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has name "ollama"', () => {
    expect(provider.name).toBe('ollama');
  });

  it('sends POST to /api/chat with stream: false', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        message: { content: 'Hi there' },
        prompt_eval_count: 10,
        eval_count: 5,
      })
    );

    await provider.chat('llama3', MESSAGES);

    expect(fetch).toHaveBeenCalledOnce();
    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.stream).toBe(false);
    expect(body.model).toBe('llama3');
    expect(body.messages).toEqual(MESSAGES);
  });

  it('normalizes response to { content, usage }', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        message: { content: 'Normalized content' },
        prompt_eval_count: 42,
        eval_count: 18,
      })
    );

    const result = await provider.chat('llama3', MESSAGES);

    expect(result).toEqual({
      content: 'Normalized content',
      usage: { promptTokens: 42, completionTokens: 18 },
    });
  });

  it('defaults missing usage counts to 0', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ message: { content: 'ok' } })
    );

    const result = await provider.chat('llama3', MESSAGES);
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('throws ProviderError on non-ok response', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ error: 'model not found' }, { ok: false, status: 404 })
    );

    await expect(provider.chat('bad-model', MESSAGES)).rejects.toThrow(ProviderError);
  });

  it('throws ProviderError with timeout message on abort', async () => {
    fetch.mockImplementation(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(provider.chat('llama3', MESSAGES, { timeout: 100 })).rejects.toThrow(
      /timed out/i
    );
  });

  it('throws ProviderError on network error', async () => {
    fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await expect(provider.chat('llama3', MESSAGES)).rejects.toThrow(ProviderError);
  });

  it('isAvailable returns true when server responds ok', async () => {
    fetch.mockResolvedValueOnce(fakeResponse({}, { ok: true }));
    expect(await provider.isAvailable()).toBe(true);
  });

  it('isAvailable returns false on network error', async () => {
    fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await provider.isAvailable()).toBe(false);
  });

  it('strips trailing slashes from baseUrl', () => {
    const p = new OllamaProvider(null, 'http://localhost:11434///');
    expect(p.baseUrl).toBe('http://localhost:11434');
  });
});

// ── OpenAI ───────────────────────────────────────────────────────────────────

describe('OpenAIProvider', () => {
  let provider;

  beforeEach(() => {
    provider = new OpenAIProvider('sk-test-key');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has name "openai"', () => {
    expect(provider.name).toBe('openai');
  });

  it('sends POST to /v1/chat/completions with Bearer auth', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        choices: [{ message: { content: 'Hello!' } }],
        usage: { prompt_tokens: 15, completion_tokens: 8 },
      })
    );

    await provider.chat('gpt-4o', MESSAGES);

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(opts.headers['Authorization']).toBe('Bearer sk-test-key');
    const body = JSON.parse(opts.body);
    expect(body.model).toBe('gpt-4o');
    expect(body.messages).toEqual(MESSAGES);
  });

  it('normalizes response to { content, usage }', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        choices: [{ message: { content: 'Normalized' } }],
        usage: { prompt_tokens: 20, completion_tokens: 10 },
      })
    );

    const result = await provider.chat('gpt-4o', MESSAGES);

    expect(result).toEqual({
      content: 'Normalized',
      usage: { promptTokens: 20, completionTokens: 10 },
    });
  });

  it('defaults missing usage to 0', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ choices: [{ message: { content: 'ok' } }] })
    );

    const result = await provider.chat('gpt-4o', MESSAGES);
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('throws ProviderError on non-ok response', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ error: { message: 'rate limited' } }, { ok: false, status: 429 })
    );

    await expect(provider.chat('gpt-4o', MESSAGES)).rejects.toThrow(ProviderError);
  });

  it('throws ProviderError with timeout message on abort', async () => {
    fetch.mockImplementation(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(provider.chat('gpt-4o', MESSAGES, { timeout: 100 })).rejects.toThrow(
      /timed out/i
    );
  });

  it('isAvailable returns true when API responds ok', async () => {
    fetch.mockResolvedValueOnce(fakeResponse({}, { ok: true }));
    expect(await provider.isAvailable()).toBe(true);
  });

  it('isAvailable returns false on network error', async () => {
    fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await provider.isAvailable()).toBe(false);
  });
});

// ── Anthropic ────────────────────────────────────────────────────────────────

describe('AnthropicProvider', () => {
  let provider;

  beforeEach(() => {
    provider = new AnthropicProvider('sk-ant-test');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has name "anthropic"', () => {
    expect(provider.name).toBe('anthropic');
  });

  it('sends POST to /v1/messages with correct headers', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'Hello from Claude' }],
        usage: { input_tokens: 12, output_tokens: 7 },
      })
    );

    await provider.chat('claude-sonnet-4-20250514', MESSAGES);

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(opts.headers['x-api-key']).toBe('sk-ant-test');
    expect(opts.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('separates system messages from chat messages', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'response' }],
        usage: { input_tokens: 5, output_tokens: 3 },
      })
    );

    await provider.chat('claude-sonnet-4-20250514', MESSAGES);

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    // System message should be top-level, not in messages array
    expect(body.system).toBe('You are a helpful assistant.');
    expect(body.messages).toEqual([{ role: 'user', content: 'Hello' }]);
    expect(body.max_tokens).toBe(4096);
  });

  it('omits system field when no system messages', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'response' }],
        usage: { input_tokens: 5, output_tokens: 3 },
      })
    );

    const msgs = [{ role: 'user', content: 'Hi' }];
    await provider.chat('claude-sonnet-4-20250514', msgs);

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.system).toBeUndefined();
  });

  it('normalizes response to { content, usage }', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'Normalized Anthropic' }],
        usage: { input_tokens: 30, output_tokens: 15 },
      })
    );

    const result = await provider.chat('claude-sonnet-4-20250514', MESSAGES);

    expect(result).toEqual({
      content: 'Normalized Anthropic',
      usage: { promptTokens: 30, completionTokens: 15 },
    });
  });

  it('defaults missing usage to 0', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ content: [{ text: 'ok' }] })
    );

    const result = await provider.chat('claude-sonnet-4-20250514', MESSAGES);
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('throws ProviderError on non-ok response', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ error: { message: 'invalid key' } }, { ok: false, status: 401 })
    );

    await expect(provider.chat('claude-sonnet-4-20250514', MESSAGES)).rejects.toThrow(ProviderError);
  });

  it('throws ProviderError with timeout message on abort', async () => {
    fetch.mockImplementation(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(
      provider.chat('claude-sonnet-4-20250514', MESSAGES, { timeout: 100 })
    ).rejects.toThrow(/timed out/i);
  });

  it('passes custom maxTokens option', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'ok' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );

    await provider.chat('claude-sonnet-4-20250514', MESSAGES, { maxTokens: 1024 });

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.max_tokens).toBe(1024);
  });
});

// ── Gemini ────────────────────────────────────────────────────────────────────

describe('GeminiProvider', () => {
  let provider;

  beforeEach(() => {
    provider = new GeminiProvider('gemini-test-key');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has name "gemini"', () => {
    expect(provider.name).toBe('gemini');
  });

  it('sends POST to correct Gemini URL with API key as query param', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 },
      })
    );

    await provider.chat('gemini-2.0-flash', MESSAGES);

    const [url] = fetch.mock.calls[0];
    expect(url).toContain('/v1beta/models/gemini-2.0-flash:generateContent');
    expect(url).toContain('key=gemini-test-key');
  });

  it('converts messages to Gemini format and separates system instruction', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
      })
    );

    const msgs = [
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'How are you?' },
    ];

    await provider.chat('gemini-2.0-flash', msgs);

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    // System message should be in systemInstruction, not in contents
    expect(body.systemInstruction).toEqual({
      parts: [{ text: 'Be concise.' }],
    });
    // assistant → model
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ text: 'Hello' }] },
      { role: 'user', parts: [{ text: 'How are you?' }] },
    ]);
  });

  it('omits systemInstruction when no system messages', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
      })
    );

    const msgs = [{ role: 'user', content: 'Hi' }];
    await provider.chat('gemini-2.0-flash', msgs);

    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.systemInstruction).toBeUndefined();
  });

  it('normalizes response to { content, usage }', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'Normalized Gemini' }] } }],
        usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 12 },
      })
    );

    const result = await provider.chat('gemini-2.0-flash', MESSAGES);

    expect(result).toEqual({
      content: 'Normalized Gemini',
      usage: { promptTokens: 25, completionTokens: 12 },
    });
  });

  it('defaults missing usage to 0', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      })
    );

    const result = await provider.chat('gemini-2.0-flash', MESSAGES);
    expect(result.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
  });

  it('throws ProviderError on non-ok response', async () => {
    fetch.mockResolvedValueOnce(
      fakeResponse({ error: { message: 'quota exceeded' } }, { ok: false, status: 429 })
    );

    await expect(provider.chat('gemini-2.0-flash', MESSAGES)).rejects.toThrow(ProviderError);
  });

  it('throws ProviderError with timeout message on abort', async () => {
    fetch.mockImplementation(() => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(
      provider.chat('gemini-2.0-flash', MESSAGES, { timeout: 100 })
    ).rejects.toThrow(/timed out/i);
  });

  it('isAvailable returns true when API responds ok', async () => {
    fetch.mockResolvedValueOnce(fakeResponse({}, { ok: true }));
    expect(await provider.isAvailable()).toBe(true);
  });

  it('isAvailable returns false on network error', async () => {
    fetch.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await provider.isAvailable()).toBe(false);
  });
});

// ── Cross-provider normalization ─────────────────────────────────────────────

describe('Response normalization (all providers)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const msgs = [{ role: 'user', content: 'test' }];

  it('all providers return { content: string, usage: { promptTokens: number, completionTokens: number } }', async () => {
    // Ollama
    fetch.mockResolvedValueOnce(
      fakeResponse({ message: { content: 'ollama' }, prompt_eval_count: 1, eval_count: 2 })
    );
    const ollama = await new OllamaProvider().chat('m', msgs);

    // OpenAI
    fetch.mockResolvedValueOnce(
      fakeResponse({
        choices: [{ message: { content: 'openai' } }],
        usage: { prompt_tokens: 3, completion_tokens: 4 },
      })
    );
    const openai = await new OpenAIProvider('k').chat('m', msgs);

    // Anthropic
    fetch.mockResolvedValueOnce(
      fakeResponse({
        content: [{ text: 'anthropic' }],
        usage: { input_tokens: 5, output_tokens: 6 },
      })
    );
    const anthropic = await new AnthropicProvider('k').chat('m', msgs);

    // Gemini
    fetch.mockResolvedValueOnce(
      fakeResponse({
        candidates: [{ content: { parts: [{ text: 'gemini' }] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 8 },
      })
    );
    const gemini = await new GeminiProvider('k').chat('m', msgs);

    for (const result of [ollama, openai, anthropic, gemini]) {
      expect(result).toHaveProperty('content');
      expect(typeof result.content).toBe('string');
      expect(result).toHaveProperty('usage');
      expect(typeof result.usage.promptTokens).toBe('number');
      expect(typeof result.usage.completionTokens).toBe('number');
    }
  });
});
