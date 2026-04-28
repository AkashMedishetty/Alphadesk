import { create } from 'zustand';
import { apiFetch } from '../services/api';

export const useSignalStore = create((set, get) => ({
  signals: [],

  addSignal: (signal) => {
    const state = get();
    const newSignal = {
      ...signal,
      id: signal.id || `SIG-${String(state.signals.length + 1).padStart(3, '0')}`,
      createdAt: signal.createdAt || new Date().toISOString(),
    };
    set({ signals: [newSignal, ...state.signals] });

    // Persist to server (fire-and-forget)
    apiFetch('/api/signals', {
      method: 'POST',
      body: JSON.stringify(newSignal),
    }).then((saved) => {
      // Update local state with server-assigned ID if different
      if (saved && saved.id && saved.id !== newSignal.id) {
        set((s) => ({
          signals: s.signals.map((sig) =>
            sig.id === newSignal.id ? { ...sig, ...saved } : sig
          ),
        }));
      }
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  updateSignal: (id, updates) => {
    set((state) => ({
      signals: state.signals.map((s) => (s.id === id ? { ...s, ...updates } : s)),
    }));

    // Persist to server (fire-and-forget)
    apiFetch(`/api/signals/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  removeSignal: (id) => {
    set((state) => ({
      signals: state.signals.filter((s) => s.id !== id),
    }));

    // Persist to server (fire-and-forget)
    apiFetch(`/api/signals/${id}`, {
      method: 'DELETE',
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  // Load all signals from the server — call on app startup
  loadFromServer: async () => {
    try {
      const data = await apiFetch('/api/signals?pageSize=100');
      const items = data.items || [];
      if (items.length > 0) {
        set({ signals: items });
      }
    } catch {
      // Server may not be running; use local state
    }
  },
}));
