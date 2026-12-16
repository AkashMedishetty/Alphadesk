import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import type { ClientMsg, Snapshot } from '../../../shared/protocol.ts';
import type { Config, Logger } from '../context.ts';
import { errorMessage } from '../util/errors.ts';
import { VERSION } from '../util/version.ts';
import type { AuthInfo, AuthService } from './auth.ts';
import type { HelperBridge } from './helpers.ts';
import type { Conn, Realtime } from './realtime.ts';
import type { SqliteStore } from './store.ts';

export interface WsDeps {
  config: Config;
  auth: AuthService;
  realtime: Realtime;
  store: SqliteStore;
  helpers: HelperBridge;
  log: Logger;
  snapshot: () => Snapshot;
  now: () => Date;
}

const HEARTBEAT_MS = 30_000;
const MAX_PAYLOAD = 1024 * 1024;

/** Attaches the authenticated `/ws?token=` endpoint to the HTTP server. Returns a disposer. */
export function attachWebSocket(server: Server, deps: WsDeps): () => void {
  const { auth, realtime, store, helpers, log } = deps;
  let disposed = false;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') return; // other upgrade handlers (if any) may claim it
    const info = auth.authenticate(url.searchParams.get('token') ?? undefined);
    if (!info) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, info));
  };

  function onConnection(ws: WebSocket, info: AuthInfo): void {
    const conn: Conn = {
      ws,
      deviceId: info.device.id,
      userId: info.user.id,
      kind: info.device.kind,
      subs: new Set(),
      alive: true,
    };
    const firstConn = realtime.connectionsFor(conn.deviceId).length === 0;
    realtime.sendTo(conn, {
      t: 'hello',
      userId: conn.userId,
      deviceId: conn.deviceId,
      serverTime: deps.now().toISOString(),
      version: VERSION,
      mockAI: !deps.config.anthropicApiKey,
    });
    // Mark online before the snapshot (so it is included) and before joining the fan-out set
    // (so this socket's first messages are always hello → snapshot).
    if (firstConn) store.patch('devices', conn.deviceId, { online: true, lastSeenAt: deps.now().toISOString() });
    if (conn.kind !== 'helper') realtime.sendTo(conn, { t: 'snapshot', data: deps.snapshot() });
    realtime.conns.add(conn);

    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('message', (raw: RawData) => {
      if (disposed) return;
      conn.alive = true;
      let msg: ClientMsg;
      try {
        msg = JSON.parse(raw.toString()) as ClientMsg;
      } catch {
        realtime.sendTo(conn, { t: 'error', message: 'Invalid JSON' });
        return;
      }
      try {
        handle(conn, msg);
      } catch (err) {
        log.warn('ws message failed', { error: errorMessage(err) });
        realtime.sendTo(conn, { t: 'error', message: 'Message failed' });
      }
    });
    ws.on('close', () => {
      realtime.conns.delete(conn);
      if (disposed) return; // hub is shutting down; the store may already be closed
      if (realtime.connectionsFor(conn.deviceId).length === 0) {
        store.patch('devices', conn.deviceId, { online: false, lastSeenAt: deps.now().toISOString() });
        helpers.onDisconnect(conn.deviceId);
      }
    });
    ws.on('error', (err) => log.warn('ws error', { error: errorMessage(err) }));
  }

  function handle(conn: Conn, msg: ClientMsg): void {
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;
    switch (msg.t) {
      case 'ping':
        realtime.sendTo(conn, { t: 'pong', at: typeof msg.at === 'number' ? msg.at : Date.now() });
        return;
      case 'subscribe.session':
        if (typeof msg.sessionId === 'string' && conn.subs.size < 50) conn.subs.add(msg.sessionId);
        return;
      case 'unsubscribe.session':
        conn.subs.delete(msg.sessionId);
        return;
      case 'helper.status':
        if (conn.kind === 'helper') helpers.handleStatus(conn.deviceId, msg.status, msg.capabilities);
        return;
      case 'helper.response':
        if (conn.kind === 'helper') helpers.handleResponse(conn.deviceId, msg);
        return;
      case 'helper.clipboard':
        if (conn.kind === 'helper') helpers.handleClipboard(conn.deviceId, msg.text);
        return;
      default:
        realtime.sendTo(conn, { t: 'error', message: `Unknown message type` });
    }
  }

  const heartbeat = setInterval(() => {
    for (const c of realtime.conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  server.on('upgrade', onUpgrade);
  return () => {
    disposed = true;
    clearInterval(heartbeat);
    server.off('upgrade', onUpgrade);
    realtime.closeAll();
    wss.close();
  };
}
