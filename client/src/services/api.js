// AlphaDesk API Service — connects frontend to backend
import { useAuthStore } from '../stores/authStore';

const API_BASE = 'http://localhost:3001';

// ─── Centralized Fetch Wrapper ───

/**
 * Centralized fetch wrapper that:
 * 1. Prepends the API base URL
 * 2. Attaches the JWT token as Authorization: Bearer header
 * 3. Intercepts 401 responses and redirects to /login
 * 4. Returns parsed JSON or throws with a user-friendly message
 */
export async function apiFetch(path, options = {}) {
  const { token, logout } = useAuthStore.getState();

  const headers = { ...options.headers };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  // Default to JSON content type for non-GET requests with a body
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  // Handle 401 — session expired
  if (res.status === 401) {
    logout();
    window.location.href = '/login?expired=1';
    throw new Error('Session expired');
  }

  // For non-JSON responses (e.g. CSV export), return the raw response
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new Error(`Request failed (${res.status})`);
    }
    return res;
  }

  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  return data;
}

// ─── Auth (no token needed) ───

/** Health check — returns { status, ollama, models[] } */
export async function checkHealth() {
  const res = await fetch(`${API_BASE}/api/health`);
  return res.json();
}

/** List available Ollama models */
export async function getModels() {
  const res = await fetch(`${API_BASE}/api/models`);
  return res.json();
}

/** Update server config (ollamaUrl, etc.) */
export async function updateConfig(config) {
  return apiFetch('/api/config', {
    method: 'POST',
    body: JSON.stringify(config),
  });
}

/** Single agent chat (non-streaming) */
export async function chatAgent({ model, systemPrompt, userMessage }) {
  return apiFetch('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ model, systemPrompt, userMessage, stream: false }),
  });
}

/**
 * Run full 13-agent analysis pipeline via SSE.
 * @param {Object} params - { model, prompt, enabledLLMAgents, enabledAlgoAgents, riskParams, webSearchEnabled, sensitivities, circuitBreaker }
 * @param {Object} callbacks - { onAgentStart, onAgentComplete, onAlgoComplete, onAgentError, onMasterComplete, onRiskComplete, onWebSearchStart, onWebSearchComplete, onWebSearchError, onPipelineError, onSessionCreated, onDone, onError }
 * @returns {function} abort function to cancel the stream
 */
export function runAnalysis(params, callbacks) {
  const controller = new AbortController();
  const { token, logout } = useAuthStore.getState();

  (async () => {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch(`${API_BASE}/api/analyze`, {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
        signal: controller.signal,
      });

      if (res.status === 401) {
        logout();
        window.location.href = '/login?expired=1';
        callbacks.onError?.('Session expired');
        return;
      }

      if (!res.ok) {
        callbacks.onError?.(`Server error: ${res.status}`);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // Keep incomplete line in buffer

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));
            switch (data.type) {
              case 'agent_start':
                callbacks.onAgentStart?.(data.agentId);
                break;
              case 'agent_complete':
                callbacks.onAgentComplete?.(data.agentId, data.content, data.bias);
                break;
              case 'algo_complete':
                callbacks.onAlgoComplete?.(data.agentId, data);
                break;
              case 'agent_error':
                callbacks.onAgentError?.(data.agentId, data.error);
                break;
              case 'master_complete':
                callbacks.onMasterComplete?.(data.content, data.signal);
                break;
              case 'master_error':
                callbacks.onMasterError?.(data.error);
                break;
              case 'risk_complete':
                callbacks.onRiskComplete?.(data);
                break;
              case 'web_search_start':
                callbacks.onWebSearchStart?.();
                break;
              case 'web_search_complete':
                callbacks.onWebSearchComplete?.(data.resultCount);
                break;
              case 'web_search_error':
                callbacks.onWebSearchError?.(data.error);
                break;
              case 'pipeline_error':
                callbacks.onPipelineError?.(data.error);
                break;
              case 'session_created':
                callbacks.onSessionCreated?.(data.sessionId);
                break;
              case 'done':
                callbacks.onDone?.();
                break;
            }
          } catch { /* skip unparseable */ }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        callbacks.onError?.(err.message);
      }
    }
  })();

  return () => controller.abort();
}

// ─── Signals API ───

export async function getSignals() {
  return apiFetch('/api/signals');
}

export async function saveSignal(signal) {
  return apiFetch('/api/signals', {
    method: 'POST',
    body: JSON.stringify(signal),
  });
}

// ─── Trades API ───

export async function getTrades() {
  return apiFetch('/api/trades');
}

export async function openTrade(trade) {
  return apiFetch('/api/trades', {
    method: 'POST',
    body: JSON.stringify(trade),
  });
}

export async function closeTrade(tradeId, updates) {
  return apiFetch(`/api/trades/${tradeId}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

// ─── Market Data API ───

/** Get live market index prices */
export async function getMarketLive() {
  return apiFetch('/api/market/live');
}

/** Get FII/DII flow data */
export async function getMarketFiiDii() {
  return apiFetch('/api/market/fii-dii');
}

/** Get upcoming market events */
export async function getMarketEvents() {
  return apiFetch('/api/market/events');
}

/** Get recent market news */
export async function getMarketNews() {
  return apiFetch('/api/market/news');
}

// ─── Sessions API ───

/** List analysis sessions with pagination */
export async function getSessions(page = 1, pageSize = 20) {
  return apiFetch(`/api/sessions?page=${page}&pageSize=${pageSize}`);
}

/** Get a single analysis session by ID */
export async function getSession(id) {
  return apiFetch(`/api/sessions/${id}`);
}

// ─── Export API ───

/** Export signals as CSV — triggers a file download in the browser */
export async function exportSignalsCsv() {
  const res = await apiFetch('/api/export/signals');
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `signals-export-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

// ─── Notifications API ───

/** Get recent notifications + unread count */
export async function getNotifications(limit = 50) {
  return apiFetch(`/api/notifications?limit=${limit}`);
}

/** Mark a single notification as read */
export async function markNotificationRead(id) {
  return apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
}

/** Mark all notifications as read */
export async function markAllNotificationsRead() {
  return apiFetch('/api/notifications/read-all', { method: 'POST' });
}

// ─── Backtest API ───

/** Run a new backtest */
export async function runBacktest(params) {
  return apiFetch('/api/backtest', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

/** List all backtests for the current user */
export async function getBacktests() {
  return apiFetch('/api/backtest');
}

/** Get a single backtest by ID */
export async function getBacktest(id) {
  return apiFetch(`/api/backtest/${id}`);
}

// ─── Agent Performance API ───

/** Get all agent performance metrics */
export async function getAgentPerformance() {
  return apiFetch('/api/agents/performance');
}

/** Get ranked agent leaderboard */
export async function getAgentLeaderboard() {
  return apiFetch('/api/agents/leaderboard');
}

/** Get detailed performance data for a specific agent */
export async function getAgentDetail(id) {
  return apiFetch(`/api/agents/${id}/detail`);
}

/** Export trades as CSV — triggers a file download in the browser */
export async function exportTradesCsv() {
  const res = await apiFetch('/api/export/trades');
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `trades-export-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}
