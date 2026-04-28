import { create } from 'zustand';
import { apiFetch } from '../services/api';

/**
 * Calculate realistic NSE charges for an options trade.
 * @param {number} turnover - Total turnover (entry + exit value)
 * @param {number} premium - Premium value (lots * lotSize * price)
 * @param {number} brokeragePerOrder - Brokerage per order (default ₹20 per leg)
 * @returns {{ brokerage: number, stt: number, transactionCharges: number, gst: number, sebiFee: number, stampDuty: number, totalCharges: number }}
 */
function calculateCharges(turnover, premium, brokeragePerOrder = 20) {
  const brokerage = brokeragePerOrder * 2; // entry + exit
  const stt = Math.round(premium * 0.000625 * 100) / 100; // 0.0625% on sell side premium
  const transactionCharges = Math.round(turnover * 0.00053 * 100) / 100; // 0.053% NSE
  const gst = Math.round((brokerage + transactionCharges) * 0.18 * 100) / 100; // 18% GST
  const sebiFee = Math.round(turnover * 0.000001 * 100) / 100; // ₹10 per crore
  const stampDuty = Math.round(premium * 0.00003 * 100) / 100; // 0.003% on buy side
  const totalCharges = Math.round((brokerage + stt + transactionCharges + gst + sebiFee + stampDuty) * 100) / 100;
  return { brokerage, stt, transactionCharges, gst, sebiFee, stampDuty, totalCharges };
}

export const useTradeStore = create((set, get) => ({
  trades: [],

  addTrade: (trade) => {
    const state = get();
    const newTrade = {
      ...trade,
      id: trade.id || `TRD-${String(state.trades.length + 1).padStart(3, '0')}`,
      createdAt: trade.createdAt || new Date().toISOString(),
      status: 'OPEN',
    };
    set({ trades: [newTrade, ...state.trades] });

    // Persist to server (fire-and-forget)
    apiFetch('/api/trades', {
      method: 'POST',
      body: JSON.stringify(newTrade),
    }).then((saved) => {
      // Update local state with server-assigned ID if different
      if (saved && saved.id && saved.id !== newTrade.id) {
        set((s) => ({
          trades: s.trades.map((t) =>
            t.id === newTrade.id ? { ...t, ...saved } : t
          ),
        }));
      }
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  updateTrade: (id, updates) => {
    set((state) => ({
      trades: state.trades.map((t) => (t.id === id ? { ...t, ...updates } : t)),
    }));

    // Persist to server (fire-and-forget)
    apiFetch(`/api/trades/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  closeTrade: (id, exitPrice) => {
    set((state) => ({
      trades: state.trades.map((t) => {
        if (t.id !== id) return t;
        const direction = t.action === 'BUY' ? 1 : -1;
        const qty = t.lots * t.lotSize;
        const gross = direction * (exitPrice - t.entry) * qty;
        const turnover = (t.entry + exitPrice) * qty;
        const exitPremium = exitPrice * qty;
        const charges = calculateCharges(turnover, exitPremium, t.brokerage ? t.brokerage / 2 : 20);
        return {
          ...t,
          exit: exitPrice,
          grossPnl: Math.round(gross),
          brokerage: charges.brokerage,
          stt: charges.stt,
          transactionCharges: charges.transactionCharges,
          gst: charges.gst,
          sebiFee: charges.sebiFee,
          stampDuty: charges.stampDuty,
          charges: charges.totalCharges,
          netPnl: Math.round(gross - charges.totalCharges),
          status: gross > 0 ? 'WIN' : 'LOSS',
          closedAt: new Date().toISOString(),
        };
      }),
    }));

    // Also persist to server via PATCH (fire-and-forget)
    // The server-side close is already called by TradeBook via closeTradeApi,
    // but we also fire here for consistency if called directly
    const closedTrade = get().trades.find((t) => t.id === id);
    if (closedTrade) {
      apiFetch(`/api/trades/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          exitPrice: closedTrade.exit,
          grossPnl: closedTrade.grossPnl,
          brokerage: closedTrade.brokerage,
          stt: closedTrade.stt,
          transactionCharges: closedTrade.transactionCharges,
          gst: closedTrade.gst,
          sebiFee: closedTrade.sebiFee,
          stampDuty: closedTrade.stampDuty,
          netPnl: closedTrade.netPnl,
          status: closedTrade.status,
          closedAt: closedTrade.closedAt,
        }),
      }).catch(() => {
        // Server may not be running; keep local state
      });
    }
  },

  removeTrade: (id) => {
    set((state) => ({
      trades: state.trades.filter((t) => t.id !== id),
    }));

    // Persist to server (fire-and-forget)
    apiFetch(`/api/trades/${id}`, {
      method: 'DELETE',
    }).catch(() => {
      // Server may not be running; keep local state
    });
  },

  // Load all trades from the server — call on app startup
  loadFromServer: async () => {
    try {
      const data = await apiFetch('/api/trades?pageSize=100');
      const items = data.items || [];
      if (items.length > 0) {
        set({ trades: items });
      }
    } catch {
      // Server may not be running; use local state
    }
  },
}));
