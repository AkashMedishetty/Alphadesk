import type { WebSocket } from 'ws';
import type { DeviceKind, ID, ServerMsg } from '../../../shared/protocol.ts';

export interface Conn {
  ws: WebSocket;
  deviceId: ID;
  userId: ID;
  kind: DeviceKind;
  /** Sessions this connection receives session.log lines for. */
  subs: Set<ID>;
  alive: boolean;
}

const OPEN = 1;

/** Registry of live WebSocket connections + fan-out helpers. No I/O besides ws.send. */
export class Realtime {
  readonly conns = new Set<Conn>();

  private send(conn: Conn, data: string): void {
    if (conn.ws.readyState !== OPEN) return;
    try {
      conn.ws.send(data);
    } catch {
      /* socket closing; ignore */
    }
  }

  sendTo(conn: Conn, msg: ServerMsg): void {
    this.send(conn, JSON.stringify(msg));
  }

  /** To every UI client (helpers only receive helper.request + control messages). */
  broadcast(msg: ServerMsg): void {
    if (this.conns.size === 0) return;
    const data = JSON.stringify(msg);
    for (const c of this.conns) if (c.kind !== 'helper') this.send(c, data);
  }

  toSessionSubscribers(sessionId: ID, msg: ServerMsg): void {
    let data: string | undefined;
    for (const c of this.conns) {
      if (!c.subs.has(sessionId)) continue;
      data ??= JSON.stringify(msg);
      this.send(c, data);
    }
  }

  /** Returns number of connections the message was sent to. */
  toDevice(deviceId: ID, msg: ServerMsg): number {
    let n = 0;
    let data: string | undefined;
    for (const c of this.conns) {
      if (c.deviceId !== deviceId || c.ws.readyState !== OPEN) continue;
      data ??= JSON.stringify(msg);
      this.send(c, data);
      n++;
    }
    return n;
  }

  connectionsFor(deviceId: ID): Conn[] {
    return [...this.conns].filter((c) => c.deviceId === deviceId);
  }

  onlineDeviceIds(kind?: DeviceKind): ID[] {
    const ids = new Set<ID>();
    for (const c of this.conns) if (!kind || c.kind === kind) ids.add(c.deviceId);
    return [...ids];
  }

  closeAll(code = 1001, reason = 'server shutting down'): void {
    for (const c of this.conns) {
      try {
        c.ws.close(code, reason);
      } catch {
        /* ignore */
      }
    }
    this.conns.clear();
  }
}
