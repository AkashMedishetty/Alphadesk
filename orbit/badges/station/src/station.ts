/**
 * Station composition root: wires DB, repositories, print queue, printers, webhooks, sync, hub link and the
 * HTTP server. `createStation()` is used by the CLI and by tests (everything injectable).
 */
import type { FetchLike, FontSet } from '@orbit/badge-core';
import { ASSETS_DIR, loadDefaultFonts } from '@orbit/badge-core/node';
import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { Attendees } from './attendees.ts';
import { Auth, type AuthInfo, ensurePin } from './auth.ts';
import { type StationConfig, VERSION } from './config.ts';
import { Db } from './db.ts';
import { EventBus } from './events.ts';
import { clientIp, HANDLED, HttpError, readBody, Reply, type RequestCtx, Router, send, sendJson } from './http.ts';
import { HubLink, type HubStatus } from './hub.ts';
import { createLogger, type Logger } from './log.ts';
import { MediaProfiles } from './media.ts';
import { createExec, type Exec } from './printers/exec.ts';
import type { MdnsBrowseOptions } from './printers/mdns.ts';
import { Printers } from './printers/registry.ts';
import { PrintQueue, type QueueTiming } from './queue.ts';
import { registerRoutes } from './routes.ts';
import { StationService } from './service.ts';
import { Settings } from './settings.ts';
import { StaticFiles } from './static.ts';
import { SourceSync } from './sync.ts';
import { Templates } from './templates.ts';
import { randomToken } from './util.ts';
import { Webhooks, type WebhooksOptions } from './webhooks.ts';

export interface StationOptions {
  config: StationConfig;
  log?: Logger;
  /** Command runner for CUPS tools (tests: fake-cups shims). */
  exec?: Exec;
  /** fetch for webhooks, source sync and hub pairing. */
  fetch?: typeof fetch;
  /** fetch for IPP printers. */
  ippFetch?: FetchLike;
  queueTiming?: Partial<QueueTiming>;
  webhooks?: WebhooksOptions;
  /** Printer status poll interval (ms). Default 30 000; 0 disables polling. */
  statusPollMs?: number;
  mdns?: MdnsBrowseOptions;
  readSysDeviceIds?: () => string[];
  /** usb-direct backend: sysfs / device roots (tests: temp dirs). */
  usb?: { sysRoot?: string; devRoot?: string };
  virtualPrintMs?: number;
  /** Start background workers (queue, webhooks, sync, status poller, hub link). Default true. */
  background?: boolean;
  hubWebSocket?: ConstructorParameters<typeof HubLink>[0]['WebSocketImpl'];
  hubIntervalMs?: number;
  /** Create the virtual (PNG) printer on first run. Default true. */
  ensureVirtualPrinter?: boolean;
}

export interface Station {
  config: StationConfig;
  log: Logger;
  db: Db;
  exec: Exec;
  settings: Settings;
  auth: Auth;
  attendees: Attendees;
  profiles: MediaProfiles;
  templates: Templates;
  printers: Printers;
  queue: PrintQueue;
  webhooks: Webhooks;
  sync: SourceSync;
  service: StationService;
  bus: EventBus;
  statics: StaticFiles;
  server: Server;
  hubLink: HubLink | null;
  startedAt: number;
  /** PIN generated on first run (print it once). */
  generatedPin?: string;
  fonts(): FontSet;
  hubStatus(): HubStatus;
  corsOrigins(): string[];
  listen(): Promise<{ port: number; url: string }>;
  close(): Promise<void>;
}

const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'];

export function createStation(o: StationOptions): Station {
  const config = o.config;
  const log = o.log ?? createLogger(config.logLevel);
  const db = new Db(join(config.dataDir, 'station.db'));
  const settings = new Settings(db);
  const auth = new Auth(db, settings);
  const { generated } = ensurePin(auth, config.pin);
  if (config.name && settings.get('stationName') === 'Badge Station') settings.set('stationName', config.name);
  if (!settings.get('webhookSecret')) settings.set('webhookSecret', randomToken('whsec_', 24));
  const bus = new EventBus();
  const attendees = new Attendees(db);
  const profiles = new MediaProfiles(db);
  const templates = new Templates(settings);
  const exec = o.exec ?? createExec();
  const printers = new Printers(db, {
    exec,
    dataDir: config.dataDir,
    fetch: o.ippFetch,
    log,
    virtualPrintMs: o.virtualPrintMs,
    mdns: o.mdns,
    readSysDeviceIds: o.readSysDeviceIds,
    usb: o.usb ?? config.usb,
    onStatus: (p) => bus.emit('printer', p),
  });
  if (o.ensureVirtualPrinter !== false) printers.ensureVirtual();
  const webhooks = new Webhooks(db, settings, log, { fetch: o.fetch, ...o.webhooks });
  let fontSet: FontSet | null = null;
  const fonts = () => (fontSet ??= loadDefaultFonts());
  const queue = new PrintQueue({ db, attendees, printers, profiles, templates, settings, bus, webhooks, log, fonts, timing: o.queueTiming });
  const service = new StationService(attendees, queue, bus, webhooks, settings);
  const sync = new SourceSync({ settings, attendees, service, webhooks, bus, log, fetch: o.fetch });
  const statics = new StaticFiles(config.kioskDist);
  const startedAt = Date.now();

  const hubStatus = (): HubStatus => {
    const st = attendees.stats();
    const q = queue.stats();
    const p = printers.defaultPrinter();
    const out: HubStatus = {
      role: 'badge-station',
      name: settings.get('stationName'),
      event: settings.get('eventName'),
      attendees: st.attendees,
      checkedIn: st.checkedIn,
      printed: st.printed,
      queue: q.active,
      failed: q.failed,
      printer: p ? `${p.name}: ${p.status?.summary ?? 'unknown'}` : 'none',
    };
    if (p?.status?.tonerPercent !== null && p?.status?.tonerPercent !== undefined) out.toner = p.status.tonerPercent;
    return out;
  };

  const hubToken = settings.getRaw<string | null>('hubToken', null);
  const hubUrl = config.hubUrl ?? settings.getRaw<string | null>('hubUrl', null);
  const hubLink =
    hubUrl && hubToken
      ? new HubLink({
          hubUrl,
          token: hubToken,
          getStatus: hubStatus,
          onNotify: (args) => bus.emit('notice', { title: String(args.title ?? 'Orbit'), body: args.body === undefined ? undefined : String(args.body), at: new Date().toISOString() }),
          log,
          intervalMs: o.hubIntervalMs,
          WebSocketImpl: o.hubWebSocket,
        })
      : null;

  const corsOrigins = () => [...new Set([...settings.get('corsOrigins'), ...config.corsOrigins, ...(config.dev ? DEV_ORIGINS : [])])];

  const router = new Router<AuthInfo>();
  const station: Station = {
    config,
    log,
    db,
    exec,
    settings,
    auth,
    attendees,
    profiles,
    templates,
    printers,
    queue,
    webhooks,
    sync,
    service,
    bus,
    statics,
    server: null as unknown as Server,
    hubLink,
    startedAt,
    generatedPin: generated,
    fonts,
    hubStatus,
    corsOrigins,
    listen: async () => ({ port: 0, url: '' }),
    close: async () => {},
  };
  registerRoutes(router, station);

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const method = (req.method ?? 'GET').toUpperCase();
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://station.local');
    } catch {
      sendJson(req, res, 400, { error: 'bad URL' });
      return;
    }
    const path = url.pathname;
    const cors: Record<string, string> = {};
    const origin = req.headers.origin;
    if (origin && path.startsWith('/api/')) {
      const allowed = corsOrigins();
      if (allowed.includes('*') || allowed.includes(origin)) {
        cors['access-control-allow-origin'] = allowed.includes('*') ? '*' : origin;
        cors.vary = 'Origin';
        cors['access-control-expose-headers'] = 'Content-Type';
      }
    }
    if (method === 'OPTIONS') {
      if (!cors['access-control-allow-origin']) {
        res.writeHead(403, { 'content-type': 'text/plain' });
        res.end('CORS origin not allowed');
        return;
      }
      res.writeHead(204, {
        ...cors,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': 'Authorization, Content-Type, X-Api-Key, X-Request-Id',
        'access-control-max-age': '600',
      });
      res.end();
      return;
    }
    if (!path.startsWith('/api/')) {
      if (path.startsWith('/badge-core/')) {
        // fonts for the kiosk's in-browser renderer
        if (serveCoreAsset(req, res, path.slice('/badge-core/'.length))) return;
      }
      if ((method === 'GET' || method === 'HEAD') && statics.serve(req, res, path)) return;
      sendJson(req, res, 404, { error: 'not found' });
      return;
    }
    const m = router.match(method, path);
    if (!m.route) {
      if (m.allowed.length) sendJson(req, res, 405, { error: `method ${method} not allowed` }, { ...cors, allow: m.allowed.join(', ') });
      else sendJson(req, res, 404, { error: `no such endpoint: ${method} ${path}` }, cors);
      return;
    }
    const meta = m.route.meta;
    let bodyBuf: Buffer | null = null;
    const getBody = async () => (bodyBuf ??= await readBody(req, meta.maxBody ?? 1024 * 1024));
    let parsed: unknown;
    let parsedDone = false;
    const ctx: RequestCtx<AuthInfo> = {
      req,
      res,
      method,
      url,
      path,
      params: m.params,
      query: url.searchParams,
      auth: { role: null },
      ip: clientIp(req),
      text: async () => (await getBody()).toString('utf8'),
      json: async <T>() => {
        if (!parsedDone) {
          const raw = (await getBody()).toString('utf8').trim();
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            throw new HttpError(400, 'invalid JSON body');
          }
          parsedDone = true;
        }
        return parsed as T;
      },
    };
    try {
      if (meta.access !== 'public') {
        const authz = String(req.headers.authorization ?? '');
        const bearer = /^Bearer\s+(.+)$/i.exec(authz)?.[1]?.trim();
        const apiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : undefined;
        const qt = meta.queryToken ? (url.searchParams.get('token') ?? undefined) : undefined;
        const info = apiKey ? auth.authenticateApiKey(apiKey) : auth.authenticateToken(bearer ?? qt);
        ctx.auth = info;
        const role = info.role;
        if (!role) throw new HttpError(401, meta.access === 'apikey' ? 'Missing or invalid API key (X-Api-Key header)' : 'Sign in required');
        const ok =
          meta.access === 'staff' ? role === 'staff' : meta.access === 'kiosk' ? role === 'staff' || role === 'kiosk' : role === 'apikey' || role === 'staff';
        if (!ok) throw new HttpError(403, meta.access === 'staff' ? 'Staff PIN required' : 'Not allowed for this token');
      } else {
        const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]?.trim();
        if (bearer) ctx.auth = auth.authenticateToken(bearer);
      }
      const out = await m.route.handler(ctx);
      if (out === HANDLED) return;
      if (out instanceof Reply) {
        send(req, res, out.status, out.body, { ...cors, ...out.headers });
        return;
      }
      sendJson(req, res, 200, out ?? { ok: true }, cors);
    } catch (e) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (e instanceof HttpError) {
        sendJson(req, res, e.status, e.details ? { error: e.message, ...(e.details as object) } : { error: e.message }, cors);
        return;
      }
      log.error('request failed', { method, path, error: (e as Error).message });
      sendJson(req, res, 500, { error: 'Internal error' }, cors);
    }
  };

  const server = createServer((req, res) => {
    void handle(req, res);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  station.server = server;

  station.listen = () =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        const addr = server.address() as AddressInfo;
        const host = config.host === '0.0.0.0' || config.host === '::' ? '127.0.0.1' : config.host;
        if (o.background !== false) {
          queue.start();
          webhooks.start();
          sync.start();
          if ((o.statusPollMs ?? 30_000) > 0) printers.startPolling(o.statusPollMs ?? 30_000);
          hubLink?.start();
          // warm the fonts so the first badge is fast
          setImmediate(() => {
            try {
              fonts();
            } catch (e) {
              log.error('font loading failed', { error: (e as Error).message });
            }
          });
        }
        resolve({ port: addr.port, url: `http://${host}:${addr.port}` });
      });
    });

  let closing: Promise<void> | null = null;
  station.close = () =>
    (closing ??= (async () => {
      hubLink?.stop();
      sync.stop();
      printers.stopPolling();
      webhooks.stop();
      bus.closeAll();
      await queue.stop();
      await new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections?.();
      });
      db.close();
    })());

  return station;
}

function serveCoreAsset(req: IncomingMessage, res: ServerResponse, name: string): boolean {
  const file = basename(name);
  if (!/^[\w.-]+\.(ttf|otf|woff2?|txt)$/.test(file)) return false;
  try {
    const abs = join(ASSETS_DIR, file);
    const st = statSync(abs);
    const type = file.endsWith('.txt') ? 'text/plain; charset=utf-8' : file.endsWith('.ttf') ? 'font/ttf' : file.endsWith('.otf') ? 'font/otf' : 'font/woff2';
    send(req, res, 200, readFileSync(abs), { 'content-type': type, 'cache-control': 'public, max-age=604800', etag: `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`, 'access-control-allow-origin': '*' });
    return true;
  } catch {
    return false;
  }
}
