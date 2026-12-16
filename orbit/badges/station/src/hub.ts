/**
 * Orbit hub link: the station pairs as a helper device (platform 'badge-station', capability 'badge-print'),
 * then keeps a WebSocket open to report status every 30 s and answer `helper.request` ('status', 'notify').
 * Message shapes: orbit/shared/protocol.ts (ClientMsg / ServerMsg).
 */
import type { ClientMsg, HelperAction, ServerMsg } from '../../../shared/protocol.ts';
import type { Logger } from './log.ts';

export type HubStatus = Record<string, string | number | boolean>;

export const HUB_CAPABILITIES = ['badge-print', 'status'];

export interface PairResult {
  deviceToken: string;
  device: { id: string; name: string };
}

/** Pairing flow: POST /api/pair/start → (user types the 6-digit code shown on the hub) → POST /api/pair/complete. */
export async function pairWithHub(o: {
  hubUrl: string;
  name: string;
  promptCode: () => Promise<string>;
  fetch?: typeof fetch;
}): Promise<PairResult> {
  const f = o.fetch ?? fetch;
  const base = o.hubUrl.replace(/\/+$/, '');
  const post = async (path: string, body: unknown) => {
    const res = await f(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`${path}: ${typeof json.error === 'string' ? json.error : `HTTP ${res.status}`}`);
    return json;
  };
  const start = await post('/api/pair/start', { name: o.name, kind: 'helper', platform: 'badge-station' });
  if (typeof start.pairingId !== 'string') throw new Error('hub did not return a pairingId');
  const code = (await o.promptCode()).trim();
  if (!/^\d{4,12}$/.test(code)) throw new Error('the pairing code is the 6-digit number shown on the hub');
  const done = await post('/api/pair/complete', { pairingId: start.pairingId, code });
  if (typeof done.deviceToken !== 'string') throw new Error('hub did not return a device token');
  return { deviceToken: done.deviceToken, device: done.device as PairResult['device'] };
}

export function hubWsUrl(hubUrl: string, token: string): string {
  const u = new URL(hubUrl.replace(/\/+$/, '') + '/ws');
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('token', token);
  return u.toString();
}

interface WsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: string, fn: (ev: { data?: unknown; code?: number; reason?: string }) => void): void;
}

export interface HubLinkOptions {
  hubUrl: string;
  token: string;
  getStatus: () => HubStatus;
  onNotify?: (args: Record<string, unknown>) => void;
  log: Logger;
  intervalMs?: number;
  WebSocketImpl?: new (url: string) => WsLike;
}

export class HubLink {
  private ws: WsLike | null = null;
  private timer: NodeJS.Timeout | null = null;
  private reconnect: NodeJS.Timeout | null = null;
  private backoff = 1000;
  private stopped = true;
  connected = false;
  lastError: string | null = null;

  private o: HubLinkOptions;

  constructor(o: HubLinkOptions) {
    this.o = o;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.reconnect) clearTimeout(this.reconnect);
    this.timer = this.reconnect = null;
    try {
      this.ws?.close(1000, 'station shutting down');
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.connected = false;
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  sendStatus(): void {
    this.send({ t: 'helper.status', status: this.o.getStatus(), capabilities: HUB_CAPABILITIES });
  }

  private connect(): void {
    if (this.stopped) return;
    const Impl = this.o.WebSocketImpl ?? (globalThis.WebSocket as unknown as new (url: string) => WsLike);
    let ws: WsLike;
    try {
      ws = new Impl(hubWsUrl(this.o.hubUrl, this.o.token));
    } catch (e) {
      this.lastError = (e as Error).message;
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.connected = true;
      this.backoff = 1000;
      this.lastError = null;
      this.o.log.info('connected to Orbit hub');
      this.sendStatus();
      if (this.timer) clearInterval(this.timer);
      this.timer = setInterval(() => this.sendStatus(), this.o.intervalMs ?? 30_000);
      this.timer.unref();
    });
    ws.addEventListener('message', (ev) => this.onMessage(typeof ev.data === 'string' ? ev.data : String(ev.data)));
    ws.addEventListener('close', (ev) => {
      const wasConnected = this.connected;
      this.connected = false;
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (this.ws !== ws) return;
      this.ws = null;
      if (ev.code === 4401 || ev.code === 4001 || ev.code === 1008) {
        this.lastError = 'hub rejected the station token — run `station pair-hub` again';
        this.o.log.error(this.lastError);
        return;
      }
      if (wasConnected) this.o.log.warn('hub connection lost; reconnecting');
      this.scheduleReconnect();
    });
    ws.addEventListener('error', () => {
      this.lastError = 'connection error';
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnect) return;
    const delay = this.backoff;
    this.backoff = Math.min(30_000, this.backoff * 2);
    this.reconnect = setTimeout(() => {
      this.reconnect = null;
      this.connect();
    }, delay);
    this.reconnect.unref();
  }

  private onMessage(raw: string): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw) as ServerMsg;
    } catch {
      return;
    }
    if (msg.t !== 'helper.request') return;
    const action: HelperAction = msg.action;
    try {
      if (action === 'status') {
        this.send({ t: 'helper.response', requestId: msg.requestId, ok: true, result: this.o.getStatus() });
      } else if (action === 'notify') {
        this.o.onNotify?.(msg.args ?? {});
        this.send({ t: 'helper.response', requestId: msg.requestId, ok: true, result: { shown: true } });
      } else {
        this.send({ t: 'helper.response', requestId: msg.requestId, ok: false, error: `The badge station does not support "${action}"` });
      }
    } catch (e) {
      this.send({ t: 'helper.response', requestId: msg.requestId, ok: false, error: (e as Error).message });
    }
  }
}
