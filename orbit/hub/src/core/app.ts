import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config, CreateIntegrations, CreateOrchestrator, HubContext, Logger, Orchestrator } from '../context.ts';
import { createLogger } from '../util/log.ts';
import { ApprovalService } from './approvals.ts';
import { AuthService } from './auth.ts';
import { BusImpl } from './bus.ts';
import { openDb } from './db.ts';
import { HelperBridge } from './helpers.ts';
import { NotifyService } from './notify.ts';
import { Realtime } from './realtime.ts';
import { buildSnapshot, errorHandler, registerCoreExecutors, registerCoreRoutes } from './routes.ts';
import { Scheduler } from './scheduler.ts';
import { seedDemo } from './seed.ts';
import { registerStatic } from './static.ts';
import { SqliteStore } from './store.ts';
import { attachWebSocket } from './ws.ts';

export const DEFAULT_CLIENT_DIST = join(import.meta.dirname, '..', '..', '..', 'client', 'dist');

export interface CreateHubOptions {
  config: Config;
  createOrchestrator: CreateOrchestrator;
  createIntegrations: CreateIntegrations;
  log?: Logger;
  now?: () => Date;
  clientDist?: string;
  /** Insert demo data when the DB is empty. */
  demo?: boolean;
}

export interface Hub {
  app: FastifyInstance;
  ctx: HubContext;
  db: DatabaseSync;
  store: SqliteStore;
  auth: AuthService;
  approvals: ApprovalService;
  bus: BusImpl;
  notify: NotifyService;
  helpers: HelperBridge;
  realtime: Realtime;
  scheduler: Scheduler;
  orchestrator: Orchestrator;
  /** Starts integrations + scheduler and listens on config.port (pass 0 for an ephemeral port). */
  start(opts?: { port?: number; host?: string; scheduler?: boolean }): Promise<string>;
  stop(): Promise<void>;
}

/** Assembles the hub (SPEC "Boot order") without listening. */
export async function createHub(opts: CreateHubOptions): Promise<Hub> {
  const { config } = opts;
  const log = opts.log ?? createLogger('info');
  const now = opts.now ?? (() => new Date());
  const startedAt = Date.now();

  // 1. store + ctx
  const db = openDb(config.dataDir);
  const realtime = new Realtime();
  const store = new SqliteStore(db, (msg) => realtime.broadcast(msg), now);
  const notify = new NotifyService(store, db, config, log, now);
  notify.deliver = (deviceId, msg) => void realtime.toDevice(deviceId, msg);
  const approvals = new ApprovalService(store, notify, log, now);
  const bus = new BusImpl(store, realtime, db, now);
  const helpers = new HelperBridge(store, realtime, log, now);
  const ctx: HubContext = { config, store, bus, approvals, notify, helpers, log, now, integrations: {} };

  // 2. integrations, 3. orchestrator
  const integ = opts.createIntegrations(ctx);
  ctx.integrations = integ.registry;
  const orchestrator = opts.createOrchestrator(ctx);
  // Inbound WhatsApp/Gmail messages → AI triage (+ drafted reply as a pending approval).
  integ.onInbound?.((id) => {
    void Promise.resolve()
      .then(() => orchestrator.triage(id))
      .catch((err) => log.warn('triage failed', { messageId: id, error: err instanceof Error ? err.message : String(err) }));
  });
  registerCoreExecutors({ approvals, store, helpers, orchestrator });

  const auth = new AuthService(db, store, notify, config, log, now);
  const scheduler = new Scheduler(store, notify, approvals, log, config.timezone, now);

  if (opts.demo && store.count('events') === 0) {
    seedDemo(ctx, { db });
    log.info('demo data seeded');
  }

  // 4. HTTP
  // X-Forwarded-For is only believed from a reverse proxy on this machine, so per-IP limits on the
  // public pairing/bootstrap endpoints cannot be dodged with a forged header.
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: 'loopback' });
  await app.register(cors, { origin: true, credentials: false, methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] });
  app.setErrorHandler(errorHandler(log));
  await registerCoreRoutes(app, { ctx, store, auth, approvals, bus, notify, helpers, orchestrator, realtime, startedAt });
  await app.register(async (scope) => {
    await integ.routes(scope);
  });
  await registerStatic(app, opts.clientDist ?? DEFAULT_CLIENT_DIST);

  const disposeWs = attachWebSocket(app.server, {
    config,
    auth,
    realtime,
    store,
    helpers,
    log,
    snapshot: () => buildSnapshot(store),
    now,
  });

  // Devices persisted as online from a previous run are offline until they reconnect.
  for (const d of store.list('devices', { online: true })) store.patch('devices', d.id, { online: false });

  let stopped = false;
  const hub: Hub = {
    app,
    ctx,
    db,
    store,
    auth,
    approvals,
    bus,
    notify,
    helpers,
    realtime,
    scheduler,
    orchestrator,
    async start(o = {}) {
      // 5. integrations, scheduler, listen
      await integ.start();
      if (o.scheduler !== false) scheduler.start();
      const address = await app.listen({ port: o.port ?? config.port, host: o.host ?? '0.0.0.0' });
      log.info(`Orbit hub listening on ${address} (${ctx.config.anthropicApiKey ? 'Claude' : 'mock AI'} mode)`);
      return address;
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      scheduler.stop();
      bus.dispose();
      helpers.dispose();
      disposeWs();
      try {
        await integ.stop();
      } catch (err) {
        log.warn('integrations stop failed', err);
      }
      await app.close();
      db.close();
    },
  };
  return hub;
}
