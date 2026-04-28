import { useState, useEffect } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import { AGENTS, LLM_AGENTS, ALGO_AGENTS } from '../data/agents';
import {
  Save, TestTube, Server, Shield, Bot, Sliders, RefreshCw,
  CheckCircle, XCircle, Trash2, Globe, Zap, Clock, Bell,
  Key, Briefcase,
} from 'lucide-react';
import AgentAvatar from '../components/AgentAvatar';
import { checkHealth, updateConfig } from '../services/api';

const PROVIDERS = [
  { value: 'ollama', label: 'Ollama (Local)' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Google Gemini' },
];

const CLOUD_PROVIDERS = ['openai', 'anthropic', 'gemini'];

const BROKERS = [
  { value: 'paper', label: 'Paper Trading' },
  { value: 'zerodha', label: 'Zerodha' },
  { value: 'angelone', label: 'Angel One' },
];

/** Validate a numeric field and return an error string or null */
function validateNumeric(field, value) {
  const num = Number(value);
  if (isNaN(num)) return 'Must be a number';
  switch (field) {
    case 'paperCapital':
    case 'dailyLossLimit':
    case 'weeklyLossLimit':
      return num > 0 ? null : 'Must be greater than 0';
    case 'maxRiskPct':
      return num >= 0 && num <= 100 ? null : 'Must be between 0 and 100';
    case 'minRRRatio':
      return num > 0 ? null : 'Must be greater than 0';
    case 'niftyLotSize':
    case 'bankniftyLotSize':
    case 'sensexLotSize':
      return num > 0 ? null : 'Lot size must be greater than 0';
    case 'maxOpenTrades':
      return num >= 1 && num <= 50 ? null : 'Must be between 1 and 50';
    case 'blockNearExpiryMinutes':
      return num >= 0 ? null : 'Must be 0 or greater';
    case 'brokeragePerOrder':
      return num >= 0 ? null : 'Must be 0 or greater';
    default:
      return null;
  }
}

export default function SettingsPage() {
  const settings = useSettingsStore();
  const [ollamaUrl, setOllamaUrl] = useState(settings.ollamaUrl);
  const [testingOllama, setTestingOllama] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState(settings.ollamaStatus);
  const [ollamaModels, setOllamaModels] = useState(settings.ollamaModels);
  const [selectedModel, setSelectedModel] = useState(settings.selectedModel);
  const [saved, setSaved] = useState(false);

  const testOllamaConnection = async () => {
    setTestingOllama(true);
    try {
      const res = await fetch(`${ollamaUrl}/api/tags`);
      if (res.ok) {
        const data = await res.json();
        const models = data.models || [];
        setOllamaModels(models);
        setOllamaStatus('connected');
        settings.setOllamaConnection(ollamaUrl, 'connected', models);
        try { await updateConfig({ ollamaUrl }); } catch { /* backend might not be running */ }
      } else {
        setOllamaStatus('error');
        settings.setOllamaConnection(ollamaUrl, 'error', []);
      }
    } catch {
      setOllamaStatus('error');
      settings.setOllamaConnection(ollamaUrl, 'error', []);
    }
    setTestingOllama(false);
  };

  useEffect(() => {
    testOllamaConnection();
  }, []);

  const handleModelChange = (model) => {
    setSelectedModel(model);
    settings.updateSetting('selectedModel', model);
  };

  const handleSave = () => {
    settings.updateSetting('ollamaUrl', ollamaUrl);
    settings.updateSetting('selectedModel', selectedModel);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleNumericChange = (field, rawValue) => {
    const value = Number(rawValue);
    const error = validateNumeric(field, rawValue);
    if (error) {
      settings.setValidationError(field, error);
    } else {
      settings.clearValidationError(field);
    }
    settings.updateSetting(field, value);
  };

  const clearAllData = () => {
    if (confirm('This will clear all signals, trades, and reset settings. Continue?')) {
      localStorage.removeItem('alphadesk-signals');
      localStorage.removeItem('alphadesk-trades');
      localStorage.removeItem('alphadesk-settings');
      window.location.reload();
    }
  };

  const getAgentProvider = (agentId) => {
    return settings.agentProviderConfig[agentId]?.provider || 'ollama';
  };

  const getAgentModel = (agentId) => {
    return settings.agentProviderConfig[agentId]?.model || '';
  };

  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Configure providers, agents, broker, and risk parameters</p>
        </div>
        <div className="page-header__actions">
          <button className="settings-btn settings-btn--danger" onClick={clearAllData}>
            <Trash2 size={14} /> Reset All Data
          </button>
          <button className="settings-btn settings-btn--primary" onClick={handleSave}>
            <Save size={14} /> {saved ? '✓ Saved' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="settings-grid">
        {/* ─── Ollama Connection ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Server size={18} />
            <h2 className="settings-card__title">Ollama Connection</h2>
            <div className={`ollama-status-dot ollama-status-dot--${ollamaStatus}`} />
          </div>
          <p className="settings-card__desc">
            AlphaDesk runs all agents locally through Ollama. Install it from{' '}
            <a href="https://ollama.com" target="_blank" rel="noopener noreferrer" className="settings-link">ollama.com</a>,
            then pull a model: <code className="settings-code">ollama pull mistral</code>
          </p>
          <div className="settings-field">
            <label className="settings-label">Ollama URL</label>
            <div className="settings-input-row">
              <input
                type="text"
                className="settings-input"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                id="ollama-url-input"
              />
              <button
                className="settings-btn settings-btn--primary"
                onClick={testOllamaConnection}
                disabled={testingOllama}
                id="test-ollama-btn"
              >
                {testingOllama ? <RefreshCw size={14} className="animate-spin" /> : <TestTube size={14} />}
                {testingOllama ? 'Testing...' : 'Test'}
              </button>
            </div>
            {ollamaStatus === 'connected' && (
              <div className="settings-success">
                <CheckCircle size={14} /> Connected! {ollamaModels.length} model{ollamaModels.length !== 1 ? 's' : ''} available: {ollamaModels.map(m => m.name).join(', ')}
              </div>
            )}
            {ollamaStatus === 'error' && (
              <div className="settings-error">
                <XCircle size={14} /> Cannot reach Ollama. Is it running? Try <code>ollama serve</code>
              </div>
            )}
          </div>

          {ollamaModels.length > 0 && (
            <div className="settings-field">
              <label className="settings-label">Active Model for All Agents</label>
              <select
                className="settings-select"
                value={selectedModel}
                onChange={(e) => handleModelChange(e.target.value)}
                id="model-select"
              >
                {ollamaModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({(m.size / 1e9).toFixed(1)}GB)
                  </option>
                ))}
              </select>
              <span className="settings-hint">Each agent uses the same model with a unique system prompt</span>
            </div>
          )}

          <div className="settings-field">
            <label className="settings-label">Recommended Models for P2000 (5GB VRAM)</label>
            <div className="model-chips">
              {[
                { name: 'mistral', size: '4.1GB', desc: 'Best balance' },
                { name: 'phi3:mini', size: '2.3GB', desc: 'Fast & light' },
                { name: 'llama3.2:3b', size: '2.0GB', desc: 'Compact' },
                { name: 'gemma2:2b', size: '1.6GB', desc: 'Ultralight' },
              ].map((m) => (
                <div
                  key={m.name}
                  className={`model-chip ${selectedModel === m.name ? 'model-chip--active' : ''}`}
                  onClick={() => handleModelChange(m.name)}
                >
                  <span className="model-chip__name">{m.name}</span>
                  <span className="model-chip__size">{m.size}</span>
                  <span className="model-chip__desc">{m.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ─── LLM Provider Configuration ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Key size={18} />
            <h2 className="settings-card__title">LLM Provider Configuration</h2>
          </div>
          <p className="settings-card__desc">
            Configure which LLM provider and model each agent uses. Cloud providers require an API key.
          </p>

          {/* API Keys for cloud providers */}
          <div className="settings-field" style={{ marginBottom: '1.5rem' }}>
            <label className="settings-label">Cloud Provider API Keys</label>
            <div className="settings-fields-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {CLOUD_PROVIDERS.map((provider) => {
                const needsKey = Object.values(settings.agentProviderConfig).some(
                  (c) => c.provider === provider
                );
                return (
                  <div key={provider} className="settings-field" style={{ marginBottom: 0 }}>
                    <label className="settings-label" style={{ textTransform: 'capitalize' }}>
                      {provider === 'openai' ? 'OpenAI' : provider === 'anthropic' ? 'Anthropic' : 'Gemini'} API Key
                      {needsKey && <span style={{ color: 'var(--color-amber)', marginLeft: 4 }}>●</span>}
                    </label>
                    <input
                      type="password"
                      className="settings-input"
                      placeholder={`Enter ${provider} API key`}
                      value={settings.apiKeys[provider] || ''}
                      onChange={(e) => settings.updateApiKey(provider, e.target.value)}
                    />
                  </div>
                );
              })}
            </div>
            <span className="settings-hint">API keys are stored locally and sent to the server for LLM requests. Orange dot indicates a key is needed.</span>
          </div>

          {/* Per-agent provider selection */}
          <div className="agent-toggles">
            {LLM_AGENTS.map((agent) => {
              const currentProvider = getAgentProvider(agent.id);
              const currentModel = getAgentModel(agent.id);
              const isCloud = CLOUD_PROVIDERS.includes(currentProvider);
              return (
                <div key={agent.id} className="agent-toggle-row" style={{ flexWrap: 'wrap', gap: '8px' }}>
                  <AgentAvatar agentId={agent.id} size="sm" />
                  <div className="agent-toggle-row__info" style={{ minWidth: '120px' }}>
                    <span className="agent-toggle-row__name" style={{ color: agent.color }}>{agent.name}</span>
                    <span className="agent-toggle-row__role">{agent.role}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: 'auto' }}>
                    <select
                      className="settings-select"
                      style={{ width: '160px' }}
                      value={currentProvider}
                      onChange={(e) => settings.updateAgentProvider(agent.id, e.target.value, currentModel)}
                      aria-label={`Provider for ${agent.name}`}
                    >
                      {PROVIDERS.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      className="settings-input"
                      style={{ width: '160px', flex: 'none' }}
                      placeholder={currentProvider === 'ollama' ? 'e.g. mistral' : 'e.g. gpt-4o'}
                      value={currentModel}
                      onChange={(e) => settings.updateAgentProvider(agent.id, currentProvider, e.target.value)}
                      aria-label={`Model for ${agent.name}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ─── Broker Selection ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Briefcase size={18} />
            <h2 className="settings-card__title">Broker Selection</h2>
          </div>
          <p className="settings-card__desc">
            Choose your broker for trade execution. Paper trading is the default. Zerodha and Angel One require API credentials.
          </p>
          <div className="settings-field">
            <label className="settings-label">Active Broker</label>
            <select
              className="settings-select"
              value={settings.selectedBroker}
              onChange={(e) => settings.updateBroker(e.target.value)}
              id="broker-select"
            >
              {BROKERS.map((b) => (
                <option key={b.value} value={b.value}>{b.label}</option>
              ))}
            </select>
          </div>

          {settings.selectedBroker === 'zerodha' && (
            <div className="settings-fields-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              <div className="settings-field">
                <label className="settings-label">Zerodha API Key</label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Enter API key"
                  value={settings.brokerCredentials.zerodha.apiKey}
                  onChange={(e) => settings.updateBrokerCredential('zerodha', 'apiKey', e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">Zerodha API Secret</label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Enter API secret"
                  value={settings.brokerCredentials.zerodha.apiSecret}
                  onChange={(e) => settings.updateBrokerCredential('zerodha', 'apiSecret', e.target.value)}
                />
              </div>
            </div>
          )}

          {settings.selectedBroker === 'angelone' && (
            <div className="settings-fields-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              <div className="settings-field">
                <label className="settings-label">Angel One Client ID</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="Enter client ID"
                  value={settings.brokerCredentials.angelone.clientId}
                  onChange={(e) => settings.updateBrokerCredential('angelone', 'clientId', e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">Angel One Password</label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Enter password"
                  value={settings.brokerCredentials.angelone.password}
                  onChange={(e) => settings.updateBrokerCredential('angelone', 'password', e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">Angel One TOTP Secret</label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Enter TOTP secret"
                  value={settings.brokerCredentials.angelone.totp}
                  onChange={(e) => settings.updateBrokerCredential('angelone', 'totp', e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {/* ─── LLM Agent Toggles ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Bot size={18} />
            <h2 className="settings-card__title">LLM Agents</h2>
          </div>
          <p className="settings-card__desc">Toggle agents on/off. Disabled agents won't participate in analysis.</p>
          <div className="agent-toggles">
            {LLM_AGENTS.map((agent) => {
              const enabled = settings.enabledLLMAgents.includes(agent.id);
              return (
                <div key={agent.id} className={`agent-toggle-row ${!enabled ? 'agent-toggle-row--disabled' : ''}`}>
                  <AgentAvatar agentId={agent.id} size="sm" />
                  <div className="agent-toggle-row__info">
                    <span className="agent-toggle-row__name" style={{ color: agent.color }}>{agent.name}</span>
                    <span className="agent-toggle-row__role">{agent.role}</span>
                  </div>
                  <button
                    className={`toggle-switch ${enabled ? 'toggle-switch--on' : ''}`}
                    onClick={() => settings.toggleAgent('llm', agent.id)}
                    id={`toggle-${agent.id}`}
                    aria-label={`Toggle ${agent.name}`}
                  >
                    <span className="toggle-switch__thumb" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* ─── Algo Agents ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Sliders size={18} />
            <h2 className="settings-card__title">Algo Agents</h2>
          </div>
          <p className="settings-card__desc">Algorithmic agents with sensitivity controls (1=loose, 10=strict).</p>
          <div className="agent-toggles">
            {ALGO_AGENTS.map((agent) => {
              const enabled = settings.enabledAlgoAgents.includes(agent.id);
              const sensitivity = settings.algoSensitivity[agent.id] || 5;
              return (
                <div key={agent.id} className={`agent-toggle-row ${!enabled ? 'agent-toggle-row--disabled' : ''}`}>
                  <AgentAvatar agentId={agent.id} size="sm" />
                  <div className="agent-toggle-row__info">
                    <span className="agent-toggle-row__name" style={{ color: agent.color }}>{agent.name}</span>
                    <span className="agent-toggle-row__role">{agent.shortDesc}</span>
                  </div>
                  <div className="agent-toggle-row__controls">
                    <input
                      type="range"
                      min="1"
                      max="10"
                      value={sensitivity}
                      onChange={(e) => settings.updateAlgoSensitivity(agent.id, Number(e.target.value))}
                      className="sensitivity-slider"
                      disabled={!enabled}
                      aria-label={`Sensitivity for ${agent.name}`}
                    />
                    <span className="sensitivity-value">{sensitivity}</span>
                    <button
                      className={`toggle-switch ${enabled ? 'toggle-switch--on' : ''}`}
                      onClick={() => settings.toggleAgent('algo', agent.id)}
                      aria-label={`Toggle ${agent.name}`}
                    >
                      <span className="toggle-switch__thumb" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ─── Web Search, Circuit Breaker, Near-Expiry, Notifications ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Globe size={18} />
            <h2 className="settings-card__title">Features &amp; Safety</h2>
          </div>
          <p className="settings-card__desc">
            Toggle web search augmentation, circuit breaker protection, near-expiry blocking, and browser notifications.
          </p>

          <div className="settings-toggles-grid">
            {/* Web Search */}
            <div className="settings-toggle-item">
              <div className="settings-toggle-item__info">
                <div className="settings-toggle-item__icon" style={{ color: 'var(--color-blue)' }}>
                  <Globe size={16} />
                </div>
                <div>
                  <div className="settings-toggle-item__title">Web Search Augmentation</div>
                  <div className="settings-toggle-item__desc">
                    Prepend current market news and events to LLM prompts during analysis
                  </div>
                </div>
              </div>
              <button
                className={`toggle-switch ${settings.webSearchEnabled ? 'toggle-switch--on' : ''}`}
                onClick={() => settings.updateSetting('webSearchEnabled', !settings.webSearchEnabled)}
                id="toggle-web-search"
                aria-label="Toggle web search augmentation"
              >
                <span className="toggle-switch__thumb" />
              </button>
            </div>

            {/* Circuit Breaker */}
            <div className="settings-toggle-item">
              <div className="settings-toggle-item__info">
                <div className="settings-toggle-item__icon" style={{ color: 'var(--color-red)' }}>
                  <Zap size={16} />
                </div>
                <div>
                  <div className="settings-toggle-item__title">Circuit Breaker</div>
                  <div className="settings-toggle-item__desc">
                    Automatically veto all signals when daily losses exceed the daily loss limit. Resets at 9:15 AM IST.
                  </div>
                </div>
              </div>
              <button
                className={`toggle-switch ${settings.circuitBreakerActive ? 'toggle-switch--on' : ''}`}
                onClick={() => settings.updateSetting('circuitBreakerActive', !settings.circuitBreakerActive)}
                id="toggle-circuit-breaker"
                aria-label="Toggle circuit breaker"
              >
                <span className="toggle-switch__thumb" />
              </button>
            </div>

            {/* Near-Expiry Blocking */}
            <div className="settings-toggle-item">
              <div className="settings-toggle-item__info">
                <div className="settings-toggle-item__icon" style={{ color: 'var(--color-amber)' }}>
                  <Clock size={16} />
                </div>
                <div>
                  <div className="settings-toggle-item__title">Near-Expiry Blocking</div>
                  <div className="settings-toggle-item__desc">
                    Block trade approvals within the specified minutes before 3:30 PM IST on expiry day. Set to 0 to disable.
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                <input
                  type="number"
                  className="settings-input"
                  style={{ width: '80px', flex: 'none', textAlign: 'center' }}
                  value={settings.blockNearExpiryMinutes}
                  onChange={(e) => handleNumericChange('blockNearExpiryMinutes', e.target.value)}
                  min="0"
                  id="block-near-expiry-input"
                  aria-label="Block near expiry minutes"
                />
                <span className="settings-hint" style={{ margin: 0 }}>min</span>
              </div>
            </div>
            {settings.validationErrors.blockNearExpiryMinutes && (
              <div className="settings-error" style={{ marginTop: '-8px', marginBottom: '8px', paddingLeft: '36px' }}>
                <XCircle size={12} /> {settings.validationErrors.blockNearExpiryMinutes}
              </div>
            )}

            {/* Browser Notifications */}
            <div className="settings-toggle-item">
              <div className="settings-toggle-item__info">
                <div className="settings-toggle-item__icon" style={{ color: 'var(--color-green)' }}>
                  <Bell size={16} />
                </div>
                <div>
                  <div className="settings-toggle-item__title">Browser Notifications</div>
                  <div className="settings-toggle-item__desc">
                    Receive push notifications for signals, trade closures, and circuit breaker events
                  </div>
                </div>
              </div>
              <button
                className={`toggle-switch ${settings.browserNotificationsEnabled ? 'toggle-switch--on' : ''}`}
                onClick={() => settings.updateSetting('browserNotificationsEnabled', !settings.browserNotificationsEnabled)}
                id="toggle-browser-notifications"
                aria-label="Toggle browser notifications"
              >
                <span className="toggle-switch__thumb" />
              </button>
            </div>
          </div>
        </div>

        {/* ─── Risk Parameters ─── */}
        <div className="settings-card">
          <div className="settings-card__header">
            <Shield size={18} />
            <h2 className="settings-card__title">Risk Parameters</h2>
          </div>
          <div className="settings-fields-grid">
            {[
              { key: 'paperCapital', label: 'Paper Capital (₹)', step: undefined },
              { key: 'maxRiskPct', label: 'Max Risk per Trade (%)', step: '0.5' },
              { key: 'minRRRatio', label: 'Min Risk-Reward Ratio', step: '0.25' },
              { key: 'dailyLossLimit', label: 'Daily Loss Limit (₹)', step: undefined },
              { key: 'weeklyLossLimit', label: 'Weekly Loss Limit (₹)', step: undefined },
              { key: 'maxOpenTrades', label: 'Max Open Trades', step: undefined, min: 1, max: 50 },
              { key: 'niftyLotSize', label: 'NIFTY Lot Size', step: undefined },
              { key: 'bankniftyLotSize', label: 'BANKNIFTY Lot Size', step: undefined },
            ].map(({ key, label, step, min, max }) => (
              <div className="settings-field" key={key}>
                <label className="settings-label">{label}</label>
                <input
                  type="number"
                  className={`settings-input ${settings.validationErrors[key] ? 'settings-input--error' : ''}`}
                  value={settings[key]}
                  onChange={(e) => handleNumericChange(key, e.target.value)}
                  step={step}
                  min={min}
                  max={max}
                  id={`${key}-input`}
                />
                {settings.validationErrors[key] && (
                  <div className="settings-error" style={{ marginTop: '4px' }}>
                    <XCircle size={12} /> {settings.validationErrors[key]}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="settings-toggles-row">
            <label className="settings-checkbox-label">
              <input type="checkbox" checked={settings.simulateBrokerage}
                onChange={(e) => settings.updateSetting('simulateBrokerage', e.target.checked)} className="settings-checkbox" />
              Simulate brokerage (₹{settings.brokeragePerOrder}/order)
            </label>
            <label className="settings-checkbox-label">
              <input type="checkbox" checked={settings.simulateCharges}
                onChange={(e) => settings.updateSetting('simulateCharges', e.target.checked)} className="settings-checkbox" />
              Simulate STT + charges
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
