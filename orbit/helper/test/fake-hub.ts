/** A minimal stand-in for the Orbit hub: pairing REST + authenticated /ws, on a fixed test port. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, HelperAction, ServerMsg } from '../../shared/protocol.ts';

export const PORT = 8803;
export const HUB_URL = `http://127.0.0.1:${PORT}`;

export class FakeHub {
  readonly token = 'tok-' + 'x'.repeat(40);
  readonly code = '482913';
  pairStarts: Array<Record<string, unknown>> = [];
  messages: ClientMsg[] = [];
  sockets: WebSocket[] = [];
  connections = 0;
  rejectWs = false;
  private server: Server;
  private wss = new WebSocketServer({ noServer: true });
  private waiters: Array<() => void> = [];
  private seq = 0;

  constructor() {
    this.server = createServer((req, res) => void this.http(req, res));
    this.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname !== '/ws' || req.headers.authorization !== `Bearer ${this.token}` || this.rejectWs) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.connections++;
        this.sockets.push(ws);
        ws.on('message', (raw) => {
          this.messages.push(JSON.parse(raw.toString()) as ClientMsg);
          this.notify();
        });
        ws.on('close', () => {
          this.sockets = this.sockets.filter((s) => s !== ws);
          this.notify();
        });
        this.send(ws, { t: 'hello', userId: 'u1', deviceId: 'd1', serverTime: new Date().toISOString(), version: 'test', mockAI: true });
        this.notify();
      });
    });
  }

  private async http(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : {};
    if (req.method === 'POST' && req.url === '/api/pair/start') {
      this.pairStarts.push(parsed);
      return json(200, { pairingId: 'pair1', expiresAt: new Date(Date.now() + 600_000).toISOString() });
    }
    if (req.method === 'POST' && req.url === '/api/pair/complete') {
      if (parsed.pairingId !== 'pair1') return json(404, { error: 'Pairing expired or not found; start again' });
      if (parsed.code !== this.code) return json(403, { error: 'Wrong code' });
      return json(200, {
        deviceToken: this.token,
        device: { id: 'dev-helper-1', name: String(this.pairStarts.at(-1)?.name ?? 'x'), kind: 'helper' },
        user: { id: 'u1', name: 'Akash', role: 'owner' },
      });
    }
    json(404, { error: 'not found' });
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(PORT, '127.0.0.1', () => resolve());
    });
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.terminate();
    this.wss.close();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  send(ws: WebSocket, msg: ServerMsg): void {
    ws.send(JSON.stringify(msg));
  }

  private notify(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  /** Resolves when `pred()` becomes truthy (re-checked on every hub event). */
  async waitFor<T>(pred: () => T | undefined | false, timeoutMs = 5000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = pred();
      if (v) return v;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('waitFor timed out');
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(left, 100));
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  /** Sends a helper.request on the newest socket and waits for the matching helper.response. */
  async request(action: HelperAction, args: Record<string, unknown> = {}, timeoutMs = 5000) {
    const ws = await this.waitFor(() => this.sockets.at(-1));
    const requestId = `req${++this.seq}`;
    this.send(ws, { t: 'helper.request', requestId, action, args });
    return this.waitFor(
      () => this.messages.find((m): m is Extract<ClientMsg, { t: 'helper.response' }> => m.t === 'helper.response' && m.requestId === requestId),
      timeoutMs,
    );
  }
}
