/**
 * HelperClient — keeps a WebSocket to the hub, reports status, answers helper.request, and pushes
 * clipboard changes. Reconnects with exponential backoff + jitter; never gives up.
 */
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import type { ClientMsg, HelperAction, ServerMsg } from '../../shared/protocol.ts';
import { ACTIONS, ActionError, capabilities, handleAction, realSys, type Sys } from './actions/index.ts';
import { clipboardGet, MAX_CLIPBOARD } from './actions/clipboard.ts';
import type { remoteDesktop } from './actions/remote-desktop.ts';
import { collectStatus } from './actions/status.ts';
import type { HelperConfig } from './config.ts';
import { consoleLog, type Log } from './log.ts';
import { HELPER_VERSION } from './version.ts';

export interface ClientOptions {
  cfg: HelperConfig;
  sys?: Sys;
  log?: Log;
  /** Reconnect backoff: delay = min(max, base * 2^attempt) ± 20% jitter. */
  backoff?: { baseMs: number; maxMs: number };
  /** Delay after the hub rejected our token (revoked device) — no point hammering it. */
  authFailureDelayMs?: number;
  clipboardPollMs?: number;
  /** Terminate the socket when nothing (message/ping) arrived for this long. Hub pings every 30 s. */
  staleMs?: number;
  remoteDesktop?: typeof remoteDesktop;
}

/** The hub's WebSocket URL. The device token goes in the Authorization header, never in the URL (logs). */
export function wsUrl(hubUrl: string): string {
  const u = new URL(hubUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/ws`;
  u.search = '';
  return u.toString();
}

export function backoffDelay(attempt: number, baseMs: number, maxMs: number, rand = Math.random): number {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.min(attempt, 20));
  return Math.round(raw * (0.8 + rand() * 0.4));
}

export class HelperClient extends EventEmitter {
  readonly cfg: HelperConfig;
  private sys: Sys;
  private log: Log;
  private opts: Required<Pick<ClientOptions, 'backoff' | 'authFailureDelayMs' | 'clipboardPollMs' | 'staleMs'>>;
  private ws?: WebSocket;
  private stopped = true;
  private attempt = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private statusTimer?: NodeJS.Timeout;
  private clipTimer?: NodeJS.Timeout;
  private staleTimer?: NodeJS.Timeout;
  private lastActivity = 0;
  private lastClipboard?: string;
  private clipBusy = false;
  private clipDisabled = false;
  private authFailed = false;
  private inflight = new Set<Promise<void>>();

  constructor(private options: ClientOptions) {
    super();
    this.cfg = options.cfg;
    this.sys = options.sys ?? realSys();
    this.log = options.log ?? consoleLog;
    this.opts = {
      backoff: options.backoff ?? { baseMs: 1000, maxMs: 30_000 },
      authFailureDelayMs: options.authFailureDelayMs ?? 5 * 60_000,
      clipboardPollMs: options.clipboardPollMs ?? 1500,
      staleMs: options.staleMs ?? 75_000,
    };
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
    if (this.cfg.syncClipboard) {
      this.clipTimer = setInterval(() => void this.pollClipboard(), this.opts.clipboardPollMs);
    }
  }

  /** Graceful shutdown: stop timers, wait for in-flight actions (max 5 s), close the socket. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.statusTimer);
    clearInterval(this.clipTimer);
    clearInterval(this.staleTimer);
    if (this.inflight.size) {
      await Promise.race([Promise.allSettled([...this.inflight]), new Promise((r) => setTimeout(r, 5000))]);
    }
    const ws = this.ws;
    this.ws = undefined;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          ws.terminate();
          resolve();
        }, 2000);
        ws.once('close', () => {
          clearTimeout(t);
          resolve();
        });
        if (ws.readyState === WebSocket.CONNECTING) ws.terminate();
        else ws.close(1000, 'helper shutting down');
      });
    }
    this.emit('stopped');
  }

  private connect(): void {
    if (this.stopped) return;
    const url = wsUrl(this.cfg.hubUrl);
    const ws = new WebSocket(url, {
      handshakeTimeout: 15_000,
      perMessageDeflate: false,
      headers: { 'User-Agent': `orbit-helper/${HELPER_VERSION}`, Authorization: `Bearer ${this.cfg.token}` },
    });
    this.ws = ws;
    this.authFailed = false;

    ws.on('unexpected-response', (_req, res) => {
      if (res.statusCode === 401 || res.statusCode === 403) {
        this.authFailed = true;
        this.log.error('Hub rejected this device token (revoked?). Re-pair with: orbit-helper pair');
        this.emit('auth-failed');
      } else {
        this.log.warn(`Hub answered HTTP ${res.statusCode} to the WebSocket upgrade`);
      }
      ws.terminate();
    });
    ws.on('open', () => {
      this.attempt = 0;
      this.lastActivity = Date.now();
      this.log.info(`Connected to ${this.cfg.hubUrl} as "${this.cfg.deviceName}"`);
      this.emit('connected');
      void this.sendStatus();
      clearInterval(this.statusTimer);
      this.statusTimer = setInterval(() => void this.sendStatus(), this.cfg.statusIntervalS * 1000);
      clearInterval(this.staleTimer);
      this.staleTimer = setInterval(() => {
        if (Date.now() - this.lastActivity > this.opts.staleMs) {
          this.log.warn('Connection looks dead (no traffic); reconnecting');
          ws.terminate();
        }
      }, Math.min(15_000, this.opts.staleMs / 3));
    });
    ws.on('ping', () => {
      this.lastActivity = Date.now();
    });
    ws.on('message', (raw) => {
      this.lastActivity = Date.now();
      let msg: ServerMsg;
      try {
        msg = JSON.parse(raw.toString()) as ServerMsg;
      } catch {
        return;
      }
      this.onMessage(msg);
    });
    ws.on('error', (err) => {
      if (!this.stopped) this.log.warn(`WebSocket error: ${err.message}`);
    });
    ws.on('close', () => {
      clearInterval(this.statusTimer);
      clearInterval(this.staleTimer);
      if (this.ws !== ws) return; // superseded (stop() or a newer socket)
      this.ws = undefined;
      this.emit('disconnected');
      if (this.stopped) return;
      const delay = this.authFailed ? this.opts.authFailureDelayMs : backoffDelay(this.attempt++, this.opts.backoff.baseMs, this.opts.backoff.maxMs);
      this.log.info(`Disconnected; reconnecting in ${Math.round(delay / 100) / 10}s`);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    });
  }

  private send(msg: ClientMsg): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  private onMessage(msg: ServerMsg): void {
    switch (msg.t) {
      case 'hello':
        this.emit('hello', msg);
        return;
      case 'helper.request':
        this.onRequest(msg.requestId, msg.action, msg.args);
        return;
      case 'error':
        this.log.warn(`Hub: ${msg.message}`);
        return;
      default:
        return; // helpers ignore collection sync messages
    }
  }

  private onRequest(requestId: unknown, action: unknown, args: unknown): void {
    if (typeof requestId !== 'string' || !requestId) return;
    if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) {
      this.send({ t: 'helper.response', requestId, ok: false, error: `Unsupported action: ${String(action)}` });
      return;
    }
    // Log the action name only: args may hold clipboard text or command lines.
    this.log.info(`Request ${action} (${requestId})`);
    this.emit('request', { requestId, action });
    const p = handleAction(
      {
        sys: this.sys,
        cfg: this.cfg,
        version: HELPER_VERSION,
        onClipboardSet: (text) => {
          this.lastClipboard = text.slice(0, MAX_CLIPBOARD);
        },
        remoteDesktop: this.options.remoteDesktop,
      },
      action as HelperAction,
      args,
    )
      .then((result) => {
        this.send({ t: 'helper.response', requestId, ok: true, result });
      })
      .catch((err: unknown) => {
        const message = err instanceof ActionError ? err.message : `Action failed: ${err instanceof Error ? err.message : String(err)}`;
        if (!(err instanceof ActionError)) this.log.warn(`${action} failed: ${message}`);
        this.send({ t: 'helper.response', requestId, ok: false, error: message });
      })
      .finally(() => {
        this.inflight.delete(p);
        this.emit('responded', requestId);
      });
    this.inflight.add(p);
  }

  async sendStatus(): Promise<void> {
    try {
      const status = await collectStatus(this.sys, { reportFrontApp: this.cfg.reportFrontApp, version: HELPER_VERSION });
      this.send({ t: 'helper.status', status, capabilities: capabilities(this.cfg) });
    } catch (err) {
      this.log.warn(`Status probe failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Polls the local clipboard; pushes it to the hub when it changed (and is not the hub's own echo). */
  async pollClipboard(): Promise<void> {
    if (this.clipBusy || this.clipDisabled || this.stopped) return;
    this.clipBusy = true;
    try {
      const text = await clipboardGet(this.sys);
      if (this.lastClipboard === undefined) {
        this.lastClipboard = text; // baseline: don't upload whatever was on the clipboard at startup
        return;
      }
      if (text === this.lastClipboard || !text.trim()) return;
      if (this.send({ t: 'helper.clipboard', text })) {
        this.lastClipboard = text;
        this.emit('clipboard-pushed', text.length);
      }
    } catch (err) {
      if (err instanceof ActionError && /No clipboard tool/.test(err.message)) {
        this.clipDisabled = true;
        this.log.warn(`${err.message}; clipboard sync disabled`);
      }
    } finally {
      this.clipBusy = false;
    }
  }
}
