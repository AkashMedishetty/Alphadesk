import { create } from 'zustand';

const API_BASE = 'http://localhost:3001';

export const useAuthStore = create((set, get) => ({
  token: null,
  user: null,
  loading: false,
  error: null,

  /** Register a new user. Returns { success, error? } */
  register: async (username, email, password) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Registration failed';
        set({ loading: false, error: msg });
        return { success: false, error: msg };
      }
      set({ loading: false });
      return { success: true };
    } catch (err) {
      const msg = 'Network error — is the server running?';
      set({ loading: false, error: msg });
      return { success: false, error: msg };
    }
  },

  /** Log in with username + password. Stores JWT in memory. */
  login: async (username, password) => {
    set({ loading: true, error: null });
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Login failed';
        set({ loading: false, error: msg });
        return { success: false, error: msg };
      }
      set({
        token: data.token,
        user: data.user ?? { username },
        loading: false,
        error: null,
      });
      return { success: true };
    } catch (err) {
      const msg = 'Network error — is the server running?';
      set({ loading: false, error: msg });
      return { success: false, error: msg };
    }
  },

  /** Clear auth state (log out). */
  logout: () => set({ token: null, user: null, error: null }),

  /** Clear any displayed error. */
  clearError: () => set({ error: null }),
}));
