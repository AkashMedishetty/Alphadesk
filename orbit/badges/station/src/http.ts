/**
 * A tiny HTTP toolkit on top of node:http: router with :params, JSON bodies with size limits,
 * gzip for compressible responses, typed errors. No framework (keeps the station light for Termux).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

export class HttpError extends Error {
  readonly status: number;
  readonly details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

/** Raw response a handler can return instead of a JSON-able value. */
export class Reply {
  readonly status: number;
  readonly body: Uint8Array | string;
  readonly headers: Record<string, string>;
  constructor(status: number, body: Uint8Array | string, headers: Record<string, string> = {}) {
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
  static json(status: number, value: unknown, headers: Record<string, string> = {}): Reply {
    return new Reply(status, JSON.stringify(value), { 'content-type': 'application/json; charset=utf-8', ...headers });
  }
}

/** Marker: the handler wrote the response itself (SSE, streams). */
export const HANDLED = Symbol('handled');

export interface RequestCtx<A = unknown> {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  url: URL;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  /** Set by the auth middleware. */
  auth: A;
  /** Parsed JSON body (cached). Empty body → {}. */
  json<T = Record<string, unknown>>(): Promise<T>;
  /** Raw body text (cached). */
  text(): Promise<string>;
  ip: string;
}

export type Handler<A> = (ctx: RequestCtx<A>) => unknown | Promise<unknown>;

interface Route<A> {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler<A>;
  meta: RouteMeta;
}

export interface RouteMeta {
  /** Who may call: 'public' | 'kiosk' (kiosk or staff) | 'staff' | 'apikey'. */
  access: 'public' | 'kiosk' | 'staff' | 'apikey';
  /** Accept `?token=` (EventSource / <img>). */
  queryToken?: boolean;
  /** Max body bytes (default 1 MiB). */
  maxBody?: number;
}

export class Router<A> {
  private routes: Route<A>[] = [];

  add(method: string, pattern: string, meta: RouteMeta, handler: Handler<A>): void {
    const keys: string[] = [];
    const src = pattern
      .split('/')
      .map((seg) => {
        const m = /^:([a-zA-Z_]+)(\.[a-z0-9]+)?$/.exec(seg);
        if (m) {
          keys.push(m[1]!);
          return m[2] ? `([^/]+?)${m[2].replace('.', '\\.')}` : '([^/]+)';
        }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    this.routes.push({ method, re: new RegExp(`^${src}/?$`), keys, handler, meta });
  }

  get(p: string, meta: RouteMeta, h: Handler<A>): void {
    this.add('GET', p, meta, h);
  }
  post(p: string, meta: RouteMeta, h: Handler<A>): void {
    this.add('POST', p, meta, h);
  }
  put(p: string, meta: RouteMeta, h: Handler<A>): void {
    this.add('PUT', p, meta, h);
  }
  patch(p: string, meta: RouteMeta, h: Handler<A>): void {
    this.add('PATCH', p, meta, h);
  }
  delete(p: string, meta: RouteMeta, h: Handler<A>): void {
    this.add('DELETE', p, meta, h);
  }

  /** Find a route. `allowed` lists methods that match the path (for 405). */
  match(method: string, path: string): { route: Route<A>; params: Record<string, string> } | { route: null; allowed: string[] } {
    const allowed: string[] = [];
    for (const r of this.routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) {
        allowed.push(r.method);
        continue;
      }
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => {
        try {
          params[k] = decodeURIComponent(m[i + 1]!);
        } catch {
          params[k] = m[i + 1]!;
        }
      });
      return { route: r, params };
    }
    return { route: null, allowed };
  }
}

export function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'] ?? 0);
    if (len > limit) {
      reject(new HttpError(413, `request body too large (max ${limit} bytes)`));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, `request body too large (max ${limit} bytes)`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json|x-ndjson)|image\/svg\+xml)/;

export function acceptsGzip(req: IncomingMessage): boolean {
  const ae = String(req.headers['accept-encoding'] ?? '');
  return /\bgzip\b/.test(ae) && !/\bgzip;q=0(\.0*)?\b/.test(ae);
}

/** Send a body, gzip-compressing when the client accepts it and it is worth it. */
export function send(req: IncomingMessage, res: ServerResponse, status: number, body: Uint8Array | string, headers: Record<string, string> = {}): void {
  let buf: Uint8Array = typeof body === 'string' ? Buffer.from(body) : body;
  const h: Record<string, string> = { ...headers };
  const type = h['content-type'] ?? '';
  if (buf.length >= 1024 && COMPRESSIBLE.test(type) && acceptsGzip(req) && !h['content-encoding']) {
    buf = gzipSync(buf, { level: 6 });
    h['content-encoding'] = 'gzip';
    h.vary = h.vary ? `${h.vary}, Accept-Encoding` : 'Accept-Encoding';
  }
  h['content-length'] = String(buf.length);
  res.writeHead(status, h);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

export function sendJson(req: IncomingMessage, res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  send(req, res, status, JSON.stringify(value), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
}

export function clientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

/** Require a string field in a JSON body. */
export function requireString(body: Record<string, unknown>, key: string, max = 200): string {
  const v = body[key];
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${key} is required`);
  return v.trim().slice(0, max);
}
