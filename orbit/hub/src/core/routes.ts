import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AgentSession, Approval, Command, ID, Snapshot } from '../../../shared/protocol.ts';
import type { HubContext, Orchestrator } from '../context.ts';
import { HttpError, errorMessage } from '../util/errors.ts';
import { VERSION } from '../util/version.ts';
import type { ApprovalService } from './approvals.ts';
import type { AuthInfo, AuthService } from './auth.ts';
import type { BusImpl } from './bus.ts';
import { COLLECTIONS, isCollection } from './db.ts';
import type { HelperBridge } from './helpers.ts';
import type { NotifyService } from './notify.ts';
import {
  bootstrapBody,
  clipboardBody,
  collectionSchemas,
  commandBody,
  decideBody,
  deviceActionBody,
  devicePatchBody,
  idSchema,
  inboxPatchBody,
  isWritable,
  listQuery,
  pairCompleteBody,
  pairStartBody,
  parse,
  parsePatch,
  pushSubscribeBody,
  sessionBody,
  sessionLogQuery,
  sessionMessageBody,
  userBody,
  userPatchBody,
} from './schemas.ts';
import type { SqliteStore } from './store.ts';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthInfo;
  }
}

export interface RouteDeps {
  ctx: HubContext;
  store: SqliteStore;
  auth: AuthService;
  approvals: ApprovalService;
  bus: BusImpl;
  notify: NotifyService;
  helpers: HelperBridge;
  orchestrator: Orchestrator;
  startedAt: number;
}

/** Snapshot caps (keep the first paint light on old tablets). */
export const SNAPSHOT_CAPS: Partial<Record<keyof Snapshot, number>> = { commands: 100, notices: 200, inbox: 500 };

export function buildSnapshot(store: SqliteStore): Snapshot {
  const out = {} as Record<string, unknown[]>;
  for (const c of COLLECTIONS) {
    const cap = SNAPSHOT_CAPS[c];
    out[c] = cap ? store.recent(c, cap) : store.list(c);
  }
  return out as unknown as Snapshot;
}

/** Paths reachable without a device token. */
const PUBLIC_API = new Set(['/api/health', '/api/bootstrap', '/api/pair/start', '/api/pair/complete']);
/** Non-GET paths a viewer may still call. */
const VIEWER_WRITABLE = new Set(['/api/push/subscribe']);

export function bearerToken(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h && /^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, '').trim();
  return undefined;
}

function me(req: FastifyRequest): AuthInfo {
  if (!req.auth) throw new HttpError(401, 'Not authenticated');
  return req.auth;
}

function requireOwner(req: FastifyRequest): AuthInfo {
  const a = me(req);
  if (a.user.role !== 'owner') throw new HttpError(403, 'Only an owner can do this');
  return a;
}

const TERMINAL: Command['state'][] = ['done', 'error'];

export async function registerCoreRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { ctx, store, auth, approvals, bus, notify, helpers, orchestrator } = deps;

  app.decorateRequest('auth', undefined);

  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/') && path !== '/api') return;
    if (PUBLIC_API.has(path)) return;
    const info = auth.authenticate(bearerToken(req));
    if (!info) {
      return reply.code(401).send({ error: 'Not authenticated' });
    }
    req.auth = info;
    if (info.user.role === 'viewer' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !VIEWER_WRITABLE.has(path)) {
      return reply.code(403).send({ error: 'Viewers are read-only' });
    }
  });

  // ───────────── public ─────────────
  app.get('/api/health', async () => ({
    ok: true,
    version: VERSION,
    mockAI: !ctx.config.anthropicApiKey,
    uptimeS: Math.round((Date.now() - deps.startedAt) / 1000),
    setup: auth.hasUsers(),
  }));

  app.post('/api/bootstrap', async (req) => auth.bootstrap(parse(bootstrapBody, req.body)));

  app.post('/api/pair/start', async (req) => {
    const { pairingId, expiresAt } = auth.startPairing(parse(pairStartBody, req.body));
    return { pairingId, expiresAt };
  });

  app.post('/api/pair/complete', async (req) => auth.completePairing(parse(pairCompleteBody, req.body)));

  // ───────────── identity ─────────────
  app.get('/api/me', async (req) => {
    const { user, device } = me(req);
    return { user, device };
  });

  app.get('/api/users', async () => auth.listUsers());
  app.post('/api/users', async (req) => {
    requireOwner(req);
    const body = parse(userBody, req.body);
    return auth.createUser(body.name, body.role);
  });
  app.patch<{ Params: { id: string } }>('/api/users/:id', async (req) => {
    requireOwner(req);
    return auth.updateUser(req.params.id, parse(userPatchBody, req.body));
  });

  app.get('/api/snapshot', async () => buildSnapshot(store));

  // ───────────── commands ─────────────
  app.post('/api/command', async (req, reply) => {
    const { user, device } = me(req);
    const { text } = parse(commandBody, req.body);
    const cmd = store.put('commands', {
      userId: user.id,
      deviceId: device.id,
      text,
      state: 'queued',
      steps: [],
      answer: '',
      approvalIds: [],
      createdAt: ctx.now().toISOString(),
    });
    // Ack first, think later: the orchestrator runs after the response is flushed.
    setImmediate(() => {
      try {
        orchestrator.run(cmd);
      } catch (err) {
        ctx.log.error('orchestrator.run threw', { error: errorMessage(err) });
        bus.commandStep(cmd.id, { kind: 'error', label: 'Could not start', detail: errorMessage(err) });
        bus.setCommandState(cmd.id, 'error');
      }
    });
    return reply.code(201).send(cmd);
  });

  app.post<{ Params: { id: string } }>('/api/command/:id/cancel', async (req) => {
    const cmd = store.get('commands', req.params.id);
    if (!cmd) throw new HttpError(404, 'Command not found');
    if (TERMINAL.includes(cmd.state)) return cmd;
    try {
      orchestrator.cancel(cmd.id);
    } catch (err) {
      ctx.log.warn('orchestrator.cancel threw', { error: errorMessage(err) });
    }
    const after = store.get('commands', cmd.id)!;
    if (!TERMINAL.includes(after.state)) {
      bus.commandStep(cmd.id, { kind: 'error', label: 'Cancelled' });
      bus.setCommandState(cmd.id, 'error');
    }
    return store.get('commands', cmd.id);
  });

  // ───────────── inbox ─────────────
  app.patch<{ Params: { id: string } }>('/api/inbox/:id', async (req) => {
    const patch = parsePatch(inboxPatchBody, req.body);
    const updated = store.patch('inbox', req.params.id, patch);
    if (!updated) throw new HttpError(404, 'Message not found');
    return updated;
  });

  // ───────────── approvals ─────────────
  app.post<{ Params: { id: string } }>('/api/approvals/:id/decide', async (req) => {
    const { user } = me(req);
    const body = parse(decideBody, req.body);
    return approvals.decide(req.params.id, { decision: body.decision, editedText: body.editedText, user });
  });

  // ───────────── agent sessions ─────────────
  app.get<{ Params: { id: string } }>('/api/sessions/:id/log', async (req) => {
    const q = parse(sessionLogQuery, req.query);
    if (!store.get('sessions', req.params.id)) throw new HttpError(404, 'Session not found');
    return bus.getSessionLog(req.params.id, q.after, q.limit);
  });

  app.post('/api/sessions', async (req, reply) => {
    const { user } = me(req);
    const body = parse(sessionBody, req.body);
    const auto = body.autoApprove === true && user.role === 'owner';
    const approval = approvals.request(
      {
        kind: 'agent_session',
        title: `Start agent: ${body.title}`,
        summary: body.goal,
        payload: { title: body.title, goal: body.goal },
        requestedBy: 'user',
      },
      { silent: auto },
    );
    if (!auto) return reply.code(202).send(approval);
    const decided = await approvals.decide(approval.id, { decision: 'approve', user, waitMs: 30_000 });
    const sessionId = decided.payload.sessionId;
    const session = typeof sessionId === 'string' ? store.get('sessions', sessionId) : undefined;
    if (session) return reply.code(201).send(session);
    if (decided.state === 'failed') throw new HttpError(502, decided.result ?? 'Could not start the session');
    return reply.code(202).send(decided);
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/message', async (req) => {
    const { text } = parse(sessionMessageBody, req.body);
    if (!store.get('sessions', req.params.id)) throw new HttpError(404, 'Session not found');
    await orchestrator.sessions.send(req.params.id, text);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/stop', async (req) => {
    if (!store.get('sessions', req.params.id)) throw new HttpError(404, 'Session not found');
    await orchestrator.sessions.stop(req.params.id);
    return store.get('sessions', req.params.id) as AgentSession;
  });

  // ───────────── devices & helpers ─────────────
  app.post<{ Params: { id: string } }>('/api/devices/:id/action', async (req, reply) => {
    const device = store.get('devices', req.params.id);
    if (!device) throw new HttpError(404, 'Device not found');
    const { action, args } = parse(deviceActionBody, req.body);
    if (action === 'run') {
      const cmdText = typeof args.command === 'string' ? args.command : JSON.stringify(args);
      const approval: Approval = approvals.request({
        kind: 'run_on_device',
        title: `Run on ${device.name}`,
        summary: `$ ${cmdText}`,
        payload: { deviceId: device.id, args },
        requestedBy: 'user',
      });
      return reply.code(202).send(approval);
    }
    const { requestId, promise } = helpers.dispatch(device.id, action, args, 15_000);
    try {
      const result = await promise;
      return { requestId, ok: true, result };
    } catch (err) {
      const msg = errorMessage(err);
      throw new HttpError(/offline/i.test(msg) ? 409 : 504, msg);
    }
  });

  app.patch<{ Params: { id: string } }>('/api/devices/:id', async (req) => {
    requireOwner(req);
    const body = parse(devicePatchBody, req.body);
    if (body.userId && !auth.getUser(body.userId)) throw new HttpError(400, 'userId: unknown user');
    const updated = store.patch('devices', req.params.id, body);
    if (!updated) throw new HttpError(404, 'Device not found');
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/devices/:id', async (req) => {
    requireOwner(req);
    notify.unsubscribeDevice(req.params.id);
    if (!auth.revokeDevice(req.params.id)) throw new HttpError(404, 'Device not found');
    return { ok: true };
  });

  app.get('/api/clipboard', async () => helpers.getClipboard());
  app.post('/api/clipboard', async (req) => {
    const body = parse(clipboardBody, req.body);
    const res = await helpers.setClipboard(body.text, body.deviceId);
    return { ok: true, ...res };
  });

  // ───────────── push ─────────────
  app.get('/api/push/vapid', async () => ({ publicKey: notify.vapid.publicKey }));
  app.post('/api/push/subscribe', async (req) => {
    const { device } = me(req);
    notify.subscribe(device.id, parse(pushSubscribeBody, req.body));
    return { ok: true };
  });

  // ───────────── notices ─────────────
  app.post('/api/notices/read-all', async () => {
    let n = 0;
    for (const notice of store.list('notices', { read: false })) {
      store.patch('notices', notice.id, { read: true });
      n++;
    }
    return { ok: true, count: n };
  });

  // ───────────── generic collections ─────────────
  app.get<{ Params: { collection: string } }>('/api/:collection', async (req) => {
    const c = req.params.collection;
    if (!isCollection(c)) throw new HttpError(404, 'Unknown collection');
    const { limit } = parse(listQuery, req.query);
    const cap = limit ?? SNAPSHOT_CAPS[c];
    return cap ? store.recent(c, cap) : store.list(c);
  });

  app.get<{ Params: { collection: string; id: string } }>('/api/:collection/:id', async (req) => {
    const c = req.params.collection;
    if (!isCollection(c)) throw new HttpError(404, 'Unknown collection');
    const item = store.get(c, req.params.id);
    if (!item) throw new HttpError(404, 'Not found');
    return item;
  });

  app.post<{ Params: { collection: string } }>('/api/:collection', async (req, reply) => {
    const c = req.params.collection;
    if (!isWritable(c)) throw new HttpError(isCollection(c) ? 405 : 404, 'Collection is not writable over REST');
    const body = parse(collectionSchemas[c], req.body) as Record<string, unknown>;
    if (typeof body.id === 'string' && store.get(c, body.id)) throw new HttpError(409, 'An item with this id already exists');
    checkRefs(c, body);
    if (c === 'reminders') body.userId = me(req).user.id;
    const item = store.put(c, body as never);
    return reply.code(201).send(item);
  });

  app.patch<{ Params: { collection: string; id: string } }>('/api/:collection/:id', async (req) => {
    const c = req.params.collection;
    if (!isWritable(c)) throw new HttpError(isCollection(c) ? 405 : 404, 'Collection is not writable over REST');
    const patch = parsePatch(collectionSchemas[c], req.body);
    checkRefs(c, patch);
    // Re-arming a reminder whose time changed lets it fire again.
    if (c === 'reminders' && patch.dueAt) patch.firedAt = undefined;
    const updated = store.patch(c, req.params.id, patch as never);
    if (!updated) throw new HttpError(404, 'Not found');
    return updated;
  });

  app.delete<{ Params: { collection: string; id: string } }>('/api/:collection/:id', async (req) => {
    const c = req.params.collection;
    if (!isWritable(c)) throw new HttpError(isCollection(c) ? 405 : 404, 'Collection is not writable over REST');
    if (!store.remove(c, req.params.id)) throw new HttpError(404, 'Not found');
    if (c === 'events') {
      for (const item of store.list('runsheet', { eventId: req.params.id })) store.remove('runsheet', item.id);
    }
    return { ok: true };
  });

  function checkRefs(c: string, body: Record<string, unknown>): void {
    if (c === 'runsheet' && typeof body.eventId === 'string' && !store.get('events', body.eventId)) {
      throw new HttpError(400, 'eventId: unknown event');
    }
    if (c === 'reminders' && typeof body.eventId === 'string' && !store.get('events', body.eventId)) {
      throw new HttpError(400, 'eventId: unknown event');
    }
  }
}

/** Registers the approval executors core owns, unless a module already registered one. */
export function registerCoreExecutors(deps: Pick<RouteDeps, 'approvals' | 'store' | 'helpers' | 'orchestrator'>): void {
  const { approvals, store, helpers, orchestrator } = deps;
  if (!approvals.hasExecutor('agent_session')) {
    approvals.registerExecutor('agent_session', async (approval) => {
      const title = String(approval.payload.title ?? approval.title);
      const goal = String(approval.payload.goal ?? approval.summary);
      const commandId = typeof approval.commandId === 'string' ? approval.commandId : undefined;
      const sessionId: ID = await orchestrator.sessions.start({ title, goal, commandId });
      store.patch('approvals', approval.id, { payload: { ...approval.payload, sessionId } });
      if (commandId && store.get('commands', commandId)) store.patch('commands', commandId, { sessionId });
      return `Started agent session "${title}"`;
    });
  }
  if (!approvals.hasExecutor('run_on_device')) {
    approvals.registerExecutor('run_on_device', async (approval) => {
      const deviceId = approval.payload.deviceId;
      if (typeof deviceId !== 'string') throw new Error('payload.deviceId missing');
      const args = (approval.payload.args ?? {}) as Record<string, unknown>;
      const result = await helpers.request(deviceId, 'run', args, 120_000);
      const text = typeof result === 'string' ? result : JSON.stringify(result ?? 'ok');
      return text.length > 4000 ? text.slice(0, 3999) + '…' : text;
    });
  }
  if (!approvals.hasExecutor('delete')) {
    approvals.registerExecutor('delete', async (approval) => {
      const { collection, id } = approval.payload as { collection?: unknown; id?: unknown };
      if (typeof collection !== 'string' || !isCollection(collection)) throw new Error('payload.collection invalid');
      const parsedId = idSchema.safeParse(id);
      if (!parsedId.success) throw new Error('payload.id invalid');
      if (!store.remove(collection, parsedId.data)) throw new Error('Item no longer exists');
      return `Deleted from ${collection}`;
    });
  }
}

export function errorHandler(log: HubContext['log']) {
  return (err: unknown, _req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    const e = err as { statusCode?: number; validation?: unknown; message?: string; code?: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.message ?? 'Bad request' });
    }
    log.error('unhandled route error', err);
    return reply.code(500).send({ error: 'Internal error' });
  };
}
