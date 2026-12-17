import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AgentSession, Approval, CollectionName, Command, ID, Snapshot } from '../../../shared/protocol.ts';
import type { HubContext, Orchestrator } from '../context.ts';
import { HttpError, errorMessage } from '../util/errors.ts';
import { VERSION } from '../util/version.ts';
import { GATED_ACTIONS, approvedDeviceRequest, checkDeviceArgs, describeDeviceAction } from '../util/device-actions.ts';
import type { ApprovalService } from './approvals.ts';
import type { AuthInfo, AuthService } from './auth.ts';
import type { BusImpl } from './bus.ts';
import { COLLECTIONS, isCollection } from './db.ts';
import type { HelperBridge } from './helpers.ts';
import type { NotifyService } from './notify.ts';
import type { Realtime } from './realtime.ts';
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
  realtime: Realtime;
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

/** Route patterns reachable without a device token. */
const PUBLIC_API = new Set(['/api/health', '/api/bootstrap', '/api/pair/start', '/api/pair/complete']);
/** Non-GET route patterns a viewer may still call. */
const VIEWER_WRITABLE = new Set(['/api/push/subscribe', '/api/ws/ticket']);

function decodedPath(url: string): string {
  const raw = url.split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Which "path" the auth check is about. The router decodes percent-escapes before matching, so the
 * check must use what the router matched (`routeOptions.url`, the route pattern), never the raw URL:
 * `/%61pi/snapshot` matches `/api/snapshot`. The decoded, lower-cased path is checked as well so
 * anything that looks like /api fails closed. Public routes are exempt only by their route pattern.
 */
export function authTarget(req: FastifyRequest): { api: boolean; route?: string } {
  const isApi = (p: string) => p === '/api' || p.startsWith('/api/');
  const route = req.routeOptions?.url;
  const path = decodedPath(req.url).toLowerCase().replace(/\/+/g, '/');
  // Either signal is enough (a catch-all like the SPA fallback `/*` can match an /api path).
  return { api: (route !== undefined && isApi(route)) || isApi(path), route };
}

/** Push services browsers actually use. Anything else would let a client aim hub POSTs anywhere (SSRF). */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.services\.mozilla\.com$/];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  return PUSH_HOSTS.some((re) => re.test(u.hostname.toLowerCase()));
}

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
const ENDED_SESSION: AgentSession['state'][] = ['stopped', 'error', 'done'];
const COLLECTION_NOUN: Record<string, string> = { events: 'event', vendors: 'vendor', runsheet: 'run-sheet item', reminders: 'reminder' };

/** Removes an item; deleting an event also removes its run-sheet. Returns false if it was gone. */
export function deleteItem(store: SqliteStore, c: CollectionName, id: ID): boolean {
  if (!store.remove(c, id)) return false;
  if (c === 'events') {
    for (const item of store.list('runsheet', { eventId: id })) store.remove('runsheet', item.id);
  }
  return true;
}

export async function registerCoreRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { ctx, store, auth, approvals, bus, notify, helpers, orchestrator } = deps;

  app.decorateRequest('auth', undefined);

  // Deny by default: every request whose matched route (or decoded path) is under /api needs a token,
  // except the PUBLIC_API route patterns.
  app.addHook('onRequest', async (req, reply) => {
    const { api, route } = authTarget(req);
    if (!api) return;
    if (route && PUBLIC_API.has(route)) return;
    const info = auth.authenticate(bearerToken(req));
    if (!info) {
      return reply.code(401).send({ error: 'Not authenticated' });
    }
    req.auth = info;
    if (info.user.role === 'viewer' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !(route && VIEWER_WRITABLE.has(route))) {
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

  app.post('/api/bootstrap', async (req) => auth.bootstrap(parse(bootstrapBody, req.body), req.ip));

  app.post('/api/pair/start', async (req) => {
    const { pairingId, expiresAt } = auth.startPairing(parse(pairStartBody, req.body), req.ip);
    return { pairingId, expiresAt };
  });

  app.post('/api/pair/complete', async (req) => auth.completePairing(parse(pairCompleteBody, req.body), req.ip));

  /** One-time, 60 s ticket for `/ws?ticket=` so device tokens never appear in URLs (proxy/CDN logs). */
  app.post('/api/ws/ticket', async (req) => auth.issueWsTicket(me(req).device.id));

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
    // Cancelling withdraws the command's pending approvals too, so nothing it prepared can still run.
    const withdrawn = approvals.withdrawForCommand(cmd.id, me(req).user.id);
    const after = store.get('commands', cmd.id)!;
    if (!TERMINAL.includes(after.state)) {
      bus.commandStep(cmd.id, { kind: 'error', label: 'Cancelled', detail: withdrawn ? `${withdrawn} pending approval${withdrawn === 1 ? '' : 's'} withdrawn` : undefined });
      bus.setCommandState(cmd.id, 'error');
    }
    return store.get('commands', cmd.id);
  });

  // ───────────── inbox ─────────────
  app.patch<{ Params: { id: string } }>('/api/inbox/:id', async (req) => {
    const patch = parsePatch(inboxPatchBody, req.body);
    const before = store.get('inbox', req.params.id);
    const updated = store.patch('inbox', req.params.id, patch);
    if (!updated) throw new HttpError(404, 'Message not found');
    // Mirror read/unread to the mail server (best effort, after the response).
    const setRead = ctx.integrations.email?.setRead;
    if (updated.channel === 'email' && typeof patch.read === 'boolean' && before?.read !== patch.read && setRead) {
      const read = patch.read;
      setImmediate(() => {
        setRead(updated, read).catch((err) => ctx.log.warn('mail: could not update the read flag on the server', { error: errorMessage(err) }));
      });
    }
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
    // Messaging drives a paid session, so it is owner-only like starting one.
    requireOwner(req);
    const { text } = parse(sessionMessageBody, req.body);
    const session = store.get('sessions', req.params.id);
    if (!session) throw new HttpError(404, 'Session not found');
    if (session.externalId && ENDED_SESSION.includes(session.state)) {
      throw new HttpError(409, 'This session has ended. Start a new session (it needs approval) to continue.');
    }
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
    const { user } = me(req);
    const device = store.get('devices', req.params.id);
    if (!device) throw new HttpError(404, 'Device not found');
    const body = parse(deviceActionBody, req.body);
    const action = body.action;
    const checked = checkDeviceArgs(action, body.args);
    if (!checked.ok) throw new HttpError(400, checked.error);
    const args = checked.args;
    // 'run' always needs an approval; other gated actions run on an owner's own tap and need an
    // owner's approval when anyone else asks.
    if (GATED_ACTIONS.includes(action) && (action === 'run' || user.role !== 'owner')) {
      const d = describeDeviceAction(action, args, device);
      const approval: Approval = approvals.request({
        kind: 'run_on_device',
        title: d.title,
        summary: d.summary,
        editableText: d.editableText,
        payload: { deviceId: device.id, action, args },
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
    // A revoked device must stop receiving broadcasts (and a helper stop answering) right away.
    for (const c of deps.realtime.connectionsFor(req.params.id)) {
      try {
        c.ws.close(4401, 'device revoked');
      } catch {
        /* ignore */
      }
      deps.realtime.conns.delete(c);
    }
    helpers.onDisconnect(req.params.id);
    return { ok: true };
  });

  // Clipboard text can hold passwords/OTPs: owner only, both ways.
  app.get('/api/clipboard', async (req) => {
    requireOwner(req);
    return helpers.getClipboard();
  });
  app.post('/api/clipboard', async (req) => {
    requireOwner(req);
    const body = parse(clipboardBody, req.body);
    const res = await helpers.setClipboard(body.text, body.deviceId);
    return { ok: true, ...res };
  });

  // ───────────── push ─────────────
  app.get('/api/push/vapid', async () => ({ publicKey: notify.vapid.publicKey }));
  app.post('/api/push/subscribe', async (req) => {
    const { device } = me(req);
    const sub = parse(pushSubscribeBody, req.body);
    if (!isAllowedPushEndpoint(sub.endpoint)) throw new HttpError(400, 'endpoint: not a known Web Push service URL');
    notify.subscribe(device.id, sub);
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
    // Moving it also resets the monthly anchor day (the next roll takes the new date's day).
    if (c === 'reminders' && patch.dueAt) {
      patch.firedAt = undefined;
      patch.repeatDay = undefined;
    }
    const updated = store.patch(c, req.params.id, patch as never);
    if (!updated) throw new HttpError(404, 'Not found');
    return updated;
  });

  // SPEC hard rule 1: deleting goes through an approval. An owner's own delete is that human decision
  // (it runs at once); anyone else's delete becomes a 'delete' approval. Notices are not records:
  // dismissing one is direct for everyone.
  app.delete<{ Params: { collection: string; id: string } }>('/api/:collection/:id', async (req, reply) => {
    const { user } = me(req);
    const c = req.params.collection;
    if (!isWritable(c)) throw new HttpError(isCollection(c) ? 405 : 404, 'Collection is not writable over REST');
    const item = store.get(c, req.params.id) as Record<string, unknown> | undefined;
    if (!item) throw new HttpError(404, 'Not found');
    if (user.role !== 'owner' && c !== 'notices') {
      const label = String(item.title ?? item.name ?? item.text ?? req.params.id).slice(0, 80);
      const approval = approvals.request({
        kind: 'delete',
        title: `Delete ${COLLECTION_NOUN[c] ?? c}: ${label}`,
        summary: c === 'events' ? `Delete the event "${label}" and its run-sheet.` : `Delete "${label}" from ${c}.`,
        payload: { collection: c, id: req.params.id },
        eventId: c === 'events' ? req.params.id : typeof item.eventId === 'string' ? item.eventId : undefined,
        requestedBy: 'user',
      });
      return reply.code(202).send(approval);
    }
    deleteItem(store, c, req.params.id);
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
    approvals.registerExecutor('run_on_device', async (approval, editedText) => {
      const { deviceId, action, args } = approvedDeviceRequest(approval.payload, editedText);
      const result = await helpers.request(deviceId, action, args, action === 'run' ? 120_000 : 15_000);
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
      if (!deleteItem(store, collection, parsedId.data)) throw new Error('Item no longer exists');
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
