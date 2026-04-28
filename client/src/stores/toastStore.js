import { create } from 'zustand';

let nextId = 1;

export const useToastStore = create((set) => ({
  toasts: [],

  /**
   * Add a toast notification.
   * @param {string} message - The toast message text
   * @param {'success'|'error'|'warning'|'info'} type - Toast type
   * @param {number} [duration=5000] - Auto-dismiss duration in ms
   * @returns {number} The toast id
   */
  addToast: (message, type = 'info', duration = 5000) => {
    const id = nextId++;
    set((state) => ({
      toasts: [...state.toasts, { id, message, type }],
    }));

    // Auto-dismiss after duration
    if (duration > 0) {
      setTimeout(() => {
        set((state) => ({
          toasts: state.toasts.filter((t) => t.id !== id),
        }));
      }, duration);
    }

    return id;
  },

  /**
   * Remove a toast by id.
   * @param {number} id - The toast id to remove
   */
  removeToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));
