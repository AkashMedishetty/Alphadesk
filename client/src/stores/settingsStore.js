import { create } from 'zustand';
import { apiFetch } from '../services/api';

export const useSettingsStore = create((set, get) => ({
  // Ollama connection
  ollamaUrl: 'http://localhost:11434',
  selectedModel: 'mistral',
  ollamaStatus: 'unknown', // unknown | connected | error
  ollamaModels: [],

  // Per-agent provider configuration
  // { agentId: { provider: 'ollama'|'openai'|'anthropic'|'gemini', model: string } }
  agentProviderConfig: {},

  // API keys for cloud providers
  apiKeys: {
    openai: '',
    anthropic: '',
    gemini: '',
  },

  // Broker selection
  selectedBroker: 'paper', // paper | zerodha | angelone
  brokerCredentials: {
    zerodha: { apiKey: '', apiSecret: '' },
    angelone: { clientId: '', password: '', totp: '' },
  },

  // Paper trading
  paperCapital: 100000,
  niftyLotSize: 25,
  bankniftyLotSize: 15,
  sensexLotSize: 10,
  simulateBrokerage: true,
  brokeragePerOrder: 20,
  simulateCharges: true,

  // Risk parameters
  maxRiskPct: 2,
  minRRRatio: 1.5,
  dailyLossLimit: 5000,
  weeklyLossLimit: 15000,
  maxOpenTrades: 3,
  blockNearExpiryMinutes: 30,
  circuitBreakerActive: false,

  // Web search
  webSearchEnabled: false,

  // Browser notifications
  browserNotificationsEnabled: false,

  // Enabled agents
  enabledLLMAgents: ['claude', 'gpt4o', 'gemini', 'grok', 'perplexity'],
  enabledAlgoAgents: ['momentum', 'meanrev', 'oiwatch', 'pcr', 'vix', 'ivcrush'],
  
  algoSensitivity: {
    momentum: 5, meanrev: 5, oiwatch: 5,
    pcr: 5, vix: 5, ivcrush: 5,
  },

  // Validation errors
  validationErrors: {},

  // Actions
  updateSetting: (key, value) => {
    set({ [key]: value });
    // Persist to server
    get().persistSetting(key, value);
  },
  
  setOllamaConnection: (url, status, models) => set({
    ollamaUrl: url,
    ollamaStatus: status,
    ollamaModels: models || [],
  }),

  updateAgentProvider: (agentId, provider, model) => {
    set((state) => ({
      agentProviderConfig: {
        ...state.agentProviderConfig,
        [agentId]: { provider, model },
      },
    }));
    const config = get().agentProviderConfig;
    get().persistSetting('agentProviderConfig', config);
  },

  updateApiKey: (provider, key) => {
    set((state) => ({
      apiKeys: { ...state.apiKeys, [provider]: key },
    }));
    get().persistSetting('apiKeys', get().apiKeys);
  },

  updateBroker: (broker) => {
    set({ selectedBroker: broker });
    get().persistSetting('selectedBroker', broker);
  },

  updateBrokerCredential: (broker, field, value) => {
    set((state) => ({
      brokerCredentials: {
        ...state.brokerCredentials,
        [broker]: { ...state.brokerCredentials[broker], [field]: value },
      },
    }));
    get().persistSetting('brokerCredentials', get().brokerCredentials);
  },

  setValidationError: (field, error) => set((state) => ({
    validationErrors: { ...state.validationErrors, [field]: error },
  })),

  clearValidationError: (field) => set((state) => {
    const errors = { ...state.validationErrors };
    delete errors[field];
    return { validationErrors: errors };
  }),

  updateAlgoSensitivity: (agent, value) => set((state) => ({
    algoSensitivity: { ...state.algoSensitivity, [agent]: value },
  })),

  toggleAgent: (type, agentId) => set((state) => {
    const key = type === 'llm' ? 'enabledLLMAgents' : 'enabledAlgoAgents';
    const current = state[key];
    return {
      [key]: current.includes(agentId)
        ? current.filter(id => id !== agentId)
        : [...current, agentId],
    };
  }),

  // Persist a single setting to the server
  persistSetting: async (key, value) => {
    try {
      await apiFetch(`/api/settings/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ value }),
      });
    } catch {
      // Server may not be running; local state is still valid
    }
  },

  // Load all settings from the server — call on app startup
  loadFromServer: async () => {
    try {
      const data = await apiFetch('/api/settings');
      const settings = data.settings || [];
      const updates = {};
      for (const s of settings) {
        try {
          updates[s.key] = JSON.parse(s.value);
        } catch {
          updates[s.key] = s.value;
        }
      }
      if (Object.keys(updates).length > 0) {
        set(updates);
      }
    } catch {
      // Server may not be running; use local state
    }
  },
}));
