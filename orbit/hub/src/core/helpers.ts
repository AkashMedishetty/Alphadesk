import type { HelperAction, ID } from '../../../shared/protocol.ts';
import type { Helpers, Logger } from '../context.ts';
import { newId } from '../util/id.ts';
import type { Realtime } from './realtime.ts';
import type { SqliteStore } from './store.ts';

interface Pending {
  deviceId: ID;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface ClipboardState {
  text: string;
  deviceId?: ID;
  at: string;
}

const MAX_CLIPBOARD = 100_000;
export const CLIPBOARD_TTL_MS = 10 * 60 * 1000;

/** Bridges hub ↔ desktop helpers over the shared WebSocket (devices of kind 'helper'). */
export class HelperBridge implements Helpers {
  private pending = new Map<ID, Pending>();

  constructor(
    private store: SqliteStore,
    private realtime: Realtime,
    private log: Logger,
    private now: () => Date = () => new Date(),
  ) {}

  request(deviceId: ID, action: HelperAction, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    return this.dispatch(deviceId, action, args, timeoutMs).promise;
  }

  /** Like request() but also exposes the requestId immediately. */
  dispatch(
    deviceId: ID,
    action: HelperAction,
    args: Record<string, unknown>,
    timeoutMs = 15_000,
  ): { requestId: ID; promise: Promise<unknown> } {
    const requestId = newId();
    const conns = this.realtime.connectionsFor(deviceId).filter((c) => c.kind === 'helper');
    if (conns.length === 0) {
      return { requestId, promise: Promise.reject(new Error('Helper is offline')) };
    }
    const promise = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Helper did not answer within ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      this.pending.set(requestId, { deviceId, resolve, reject, timer });
    });
    // newest connection wins if a helper reconnected and the old socket lingers
    this.realtime.sendTo(conns[conns.length - 1], { t: 'helper.request', requestId, action, args });
    return { requestId, promise };
  }

  onlineHelpers(): ID[] {
    return this.realtime.onlineDeviceIds('helper');
  }

  handleResponse(deviceId: ID, msg: { requestId: ID; ok: boolean; result?: unknown; error?: string }): void {
    const p = this.pending.get(msg.requestId);
    if (!p || p.deviceId !== deviceId) return;
    this.pending.delete(msg.requestId);
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error || 'Helper reported an error'));
  }

  handleStatus(deviceId: ID, status: Record<string, string | number | boolean>, capabilities: string[]): void {
    const clean: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(status ?? {}).slice(0, 32)) {
      if (['string', 'number', 'boolean'].includes(typeof v)) clean[k.slice(0, 64)] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
    const caps = Array.isArray(capabilities) ? capabilities.filter((c) => typeof c === 'string').slice(0, 32) : [];
    this.store.patch('devices', deviceId, {
      status: clean,
      capabilities: caps,
      online: true,
      lastSeenAt: this.now().toISOString(),
    });
  }

  handleClipboard(deviceId: ID, text: string): void {
    if (typeof text !== 'string') return;
    const state: ClipboardState = { text: text.slice(0, MAX_CLIPBOARD), deviceId, at: this.now().toISOString() };
    this.store.kv.set('clipboard', state);
  }

  /** The last synced clipboard, or empty once it is older than CLIPBOARD_TTL_MS (it may hold secrets). */
  getClipboard(): ClipboardState {
    const empty = { text: '', at: new Date(0).toISOString() };
    const state = this.store.kv.get<ClipboardState>('clipboard');
    if (!state) return empty;
    if (this.now().getTime() - Date.parse(state.at) > CLIPBOARD_TTL_MS) {
      if (state.text) this.store.kv.set<ClipboardState>('clipboard', empty); // wipe it at rest too
      return empty;
    }
    return state;
  }

  /** Stores clipboard text and pushes clipboard.set to the given helper (or all online helpers). */
  async setClipboard(text: string, deviceId?: ID): Promise<{ sent: ID[]; failed: ID[] }> {
    this.store.kv.set<ClipboardState>('clipboard', { text: text.slice(0, MAX_CLIPBOARD), at: this.now().toISOString() });
    const targets = deviceId ? [deviceId] : this.onlineHelpers();
    const results = await Promise.allSettled(targets.map((id) => this.request(id, 'clipboard.set', { text }, 5000)));
    const sent: ID[] = [];
    const failed: ID[] = [];
    results.forEach((r, i) => (r.status === 'fulfilled' ? sent : failed).push(targets[i]));
    return { sent, failed };
  }

  /** Called when a device's last connection closes: fail its in-flight requests. */
  onDisconnect(deviceId: ID): void {
    for (const [id, p] of this.pending) {
      if (p.deviceId !== deviceId) continue;
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new Error('Helper disconnected'));
    }
  }

  dispose(): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('Hub shutting down'));
      this.pending.delete(id);
    }
    this.log.info('helper bridge stopped');
  }
}
