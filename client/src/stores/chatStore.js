import { create } from 'zustand';
import { apiFetch } from '../services/api';

export const useChatStore = create((set, get) => ({
  sessions: [],
  activeSession: null,
  isAnalyzing: false,
  currentAgentId: null,
  agentResponses: {},
  masterSignal: null,
  masterRaw: null,
  riskVerdict: null,
  analysisError: null,
  abortFn: null,

  createSession: (prompt) => {
    const session = {
      id: `session-${Date.now()}`,
      prompt,
      title: prompt.slice(0, 60),
      createdAt: new Date().toISOString(),
      completed: false,
    };
    set((state) => ({
      sessions: [session, ...state.sessions],
      activeSession: session.id,
      agentResponses: {},
      masterSignal: null,
      masterRaw: null,
      riskVerdict: null,
      analysisError: null,
    }));
    return session.id;
  },

  setAnalyzing: (val) => set({ isAnalyzing: val }),
  setCurrentAgent: (id) => set({ currentAgentId: id }),
  setAbortFn: (fn) => set({ abortFn: fn }),

  addAgentResponse: (agentId, response) => set((state) => ({
    agentResponses: { ...state.agentResponses, [agentId]: response },
    currentAgentId: null,
  })),

  setMasterSignal: (signal, raw) => set({ masterSignal: signal, masterRaw: raw }),
  setRiskVerdict: (verdict) => set({ riskVerdict: verdict }),
  setAnalysisError: (err) => set({ analysisError: err }),

  resetAnalysis: () => {
    const { abortFn } = get();
    if (abortFn) abortFn();
    set({
      isAnalyzing: false,
      currentAgentId: null,
      agentResponses: {},
      masterSignal: null,
      masterRaw: null,
      riskVerdict: null,
      analysisError: null,
      abortFn: null,
    });
  },

  completeSession: () => set((state) => ({
    sessions: state.sessions.map(s =>
      s.id === state.activeSession ? { ...s, completed: true } : s
    ),
    isAnalyzing: false,
    currentAgentId: null,
    abortFn: null,
  })),

  setActiveSession: (id) => set({ activeSession: id }),

  // Load session history from the server — call on app startup
  loadFromServer: async () => {
    try {
      const data = await apiFetch('/api/sessions?pageSize=50');
      const items = data.items || [];
      if (items.length > 0) {
        // Map server sessions to the store's session format
        const sessions = items.map((s) => ({
          id: s.id,
          prompt: s.prompt,
          title: s.title,
          createdAt: s.createdAt,
          completed: s.status === 'completed',
        }));
        set({ sessions });
      }
    } catch {
      // Server may not be running; use local state
    }
  },
}));
