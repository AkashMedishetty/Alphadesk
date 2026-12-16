/**
 * The single client store (Svelte 5 runes). Holds every synced collection keyed by id, applies
 * hub messages, persists a trimmed snapshot for instant first paint, owns the WebSocket
 * (auto-reconnect with backoff + 20 s ping) and offers optimistic mutations with rollback.
 */
import type {
  AgencyEvent,
  AgentSession,
  Approval,
  ClientMsg,
  CollectionName,
  Collections,
  Command,
  Device,
  ID,
  InboxMessage,
  Notice,
  Reminder,
  RunSheetItem,
  ServerMsg,
  SessionLogLine,
  Snapshot,
  User,
  Vendor,
} from '../../../shared/protocol.ts';
import { router } from './router.svelte.ts';
import { applyMsg, emptyDB, fromSnapshot, mergeSnapshot, patchItem, pruneDB, removeItem, trimForCache, upsert, type DB } from './sync.ts';

export type ConnState = 'connecting' | 'live' | 'reconnecting' | 'offline';
export type ThemePref = 'system' | 'dark' | 'light';

interface Hello {
  userId: ID;
  deviceId: ID;
  version: string;
  mockAI: boolean;
  serverTime: string;
}

export interface Toast {
  id: number;
  level: 'info' | 'success' | 'warn' | 'urgent';
  text: string;
  action?: { label: string; run: () => void };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const LS = {
  token: 'orbit.token',
  hub: 'orbit.hubUrl',
  snap: 'orbit.snapshot',
  me: 'orbit.me',
  theme: 'orbit.theme',
  hello: 'orbit.hello',
  outbox: 'orbit.outbox',
};

/** A command typed while the hub was unreachable, replayed when the connection is back. */
interface Queued {
  tmpId: string;
  text: string;
  at: string;
}

/** No message (pong included) for this long while "live" → the socket is half-open: reconnect. */
const STALE_MS = 45_000;
/** After a resume / network change, the hub must answer a ping within this long. */
const PROBE_MS = 5_000;
/** Live upserts beyond these are pruned (oldest first), matching the hub's snapshot caps. */
const LIVE_CAPS: Partial<Record<CollectionName, number>> = { commands: 100, inbox: 500, notices: 200 };

function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function lsSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* quota / private mode: cache is best-effort */
  }
}
function lsJSON<T>(key: string): T | null {
  const raw = lsGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

type DemoApi = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** ISO-8601 UTC strings sort lexicographically: no Date.parse inside the comparator. */
const byTime = <T>(key: (x: T) => string, dir = 1) => (a: T, b: T) => {
  const ka = key(a);
  const kb = key(b);
  return ka < kb ? -dir : ka > kb ? dir : 0;
};

class OrbitStore {
  db = $state.raw<DB>(emptyDB());
  conn = $state<ConnState>('offline');
  hello = $state.raw<Hello | null>(lsJSON<Hello>(LS.hello));
  token = $state<string | null>(lsGet(LS.token));
  hubUrl = $state<string>(lsGet(LS.hub) ?? '');
  me = $state.raw<{ user: User; device: Device } | null>(lsJSON(LS.me));
  theme = $state<ThemePref>((lsGet(LS.theme) as ThemePref) || 'system');
  demo = $state(false);
  /** Ticks on each minute boundary — drives clocks and relative times without per-component timers. */
  now = $state(Date.now());
  toasts = $state<Toast[]>([]);
  /** Optimistic temp command id → real id once the hub acks. */
  aliases = $state.raw<Record<string, string>>({});
  /** True once some data (cache, snapshot or demo) is present — avoids empty-state flashes. */
  hydrated = $state(false);

  // Per-collection views. Deriveds only recompute when that collection's record identity changes.
  #events = $derived(this.db.events);
  #vendors = $derived(this.db.vendors);
  #runsheet = $derived(this.db.runsheet);
  #reminders = $derived(this.db.reminders);
  #inbox = $derived(this.db.inbox);
  #approvals = $derived(this.db.approvals);
  #commands = $derived(this.db.commands);
  #sessions = $derived(this.db.sessions);
  #devices = $derived(this.db.devices);
  #notices = $derived(this.db.notices);

  events = $derived(Object.values(this.#events).sort(byTime<AgencyEvent>((e) => e.startsAt)));
  vendors = $derived(Object.values(this.#vendors).sort((a, b) => a.name.localeCompare(b.name)));
  runsheet = $derived(Object.values(this.#runsheet).sort(byTime<RunSheetItem>((r) => r.at)));
  reminders = $derived(Object.values(this.#reminders).sort(byTime<Reminder>((r) => r.dueAt)));
  inbox = $derived(Object.values(this.#inbox).sort(byTime<InboxMessage>((m) => m.receivedAt, -1)));
  approvals = $derived(Object.values(this.#approvals).sort(byTime<Approval>((a) => a.createdAt, -1)));
  commands = $derived(Object.values(this.#commands).sort(byTime<Command>((c) => c.createdAt, -1)));
  sessions = $derived(Object.values(this.#sessions).sort(byTime<AgentSession>((s) => s.updatedAt, -1)));
  devices = $derived(Object.values(this.#devices).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)));
  notices = $derived(Object.values(this.#notices).sort(byTime<Notice>((n) => n.createdAt, -1)));

  pendingApprovals = $derived(this.approvals.filter((a) => a.state === 'pending'));
  liveSessions = $derived(this.sessions.filter((s) => s.state === 'running' || s.state === 'starting' || s.state === 'waiting'));
  unreadInbox = $derived(this.inbox.filter((m) => m.direction === 'in' && !m.read).length);
  mockAI = $derived(this.hello?.mockAI ?? false);

  #ws: WebSocket | null = null;
  #connecting = false;
  #lastMsg = 0;
  #probeTimer: ReturnType<typeof setTimeout> | undefined;
  #clockTimer: ReturnType<typeof setTimeout> | undefined;
  #deltas = new Map<ID, string>();
  #deltaRaf = 0;
  #liveInserts = 0;
  #outbox: Queued[] = lsJSON<Queued[]>(LS.outbox) ?? [];
  #replaying = false;
  #retry = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #persistTimer: ReturnType<typeof setTimeout> | undefined;
  #sessionSubs = new Map<ID, Set<(line: SessionLogLine) => void>>();
  #demoApi: DemoApi | null = null;
  #demoReady: Promise<void> | null = null;
  #toastSeq = 0;
  #started = false;

  // ─────────────── lifecycle ───────────────

  /** Returns a promise in demo mode (resolves once demo data is in), so the first paint has data. */
  start(): Promise<void> | undefined {
    if (this.#started) return;
    this.#started = true;
    this.#tick();
    const demo = /[?&]demo\b/.test(location.search) || /[?&]demo\b/.test(location.hash);
    if (demo) {
      this.demo = true;
      this.token = 'demo';
      this.#demoReady = this.startDemo();
      return this.#demoReady;
    }
    const cached = lsJSON<Snapshot>(LS.snap);
    if (cached && this.token) {
      this.db = fromSnapshot(cached);
      this.hydrated = true;
    }
    // Commands typed offline last time: show them as queued again until they are sent.
    for (const q of this.#outbox) if (!this.db.commands[q.tmpId]) this.#putQueued(q);
    if (this.token) void this.connect();
    addEventListener('online', () => {
      this.#kick();
      void this.#replayOutbox();
    });
    addEventListener('offline', () => {
      // The socket may look open for minutes after the network went away: drop it now.
      this.#dropSocket(false);
      this.conn = 'offline';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.#tick();
        this.#kick();
      }
    });
  }

  /** Updates `now` and re-arms on the next minute boundary (the UI shows minutes, not seconds). */
  #tick = () => {
    this.now = Date.now();
    clearTimeout(this.#clockTimer);
    this.#clockTimer = setTimeout(this.#tick, 60_000 - (Date.now() % 60_000) + 20);
  };

  async startDemo() {
    const mod = await import('./demo.ts');
    const { snapshot, api, hello, me } = mod.createDemo(this);
    this.#demoApi = api;
    this.hello = hello;
    this.me = me;
    this.db = fromSnapshot(snapshot);
    this.hydrated = true;
    this.conn = 'live';
  }

  // ─────────────── auth ───────────────

  setAuth(token: string, me: { user: User; device: Device }) {
    this.token = token;
    this.me = me;
    lsSet(LS.token, token);
    lsSet(LS.me, JSON.stringify(me));
    void this.connect();
  }

  setHubUrl(url: string) {
    this.hubUrl = url.trim().replace(/\/+$/, '');
    lsSet(LS.hub, this.hubUrl || null);
    if (this.token && !this.demo) {
      this.disconnect();
      void this.connect();
    }
  }

  signOut() {
    this.disconnect();
    this.token = null;
    this.me = null;
    this.hello = null;
    this.db = emptyDB();
    this.hydrated = false;
    this.#outbox = [];
    for (const k of [LS.token, LS.snap, LS.me, LS.hello, LS.outbox]) lsSet(k, null);
    if (this.demo) {
      this.demo = false;
      this.#demoApi = null;
      history.replaceState(null, '', location.pathname + '#/');
    }
  }

  setTheme(t: ThemePref) {
    this.theme = t;
    lsSet(LS.theme, t === 'system' ? null : t);
    applyTheme(t);
  }

  // ─────────────── REST ───────────────

  apiBase() {
    return (this.hubUrl || '') + '/api';
  }

  async api<T = unknown>(method: string, path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
    if (this.demo) {
      if (!this.#demoApi) await this.#demoReady;
      if (this.#demoApi) return (await this.#demoApi(method, path, body)) as T;
    }
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (opts.auth !== false && this.token) headers.authorization = 'Bearer ' + this.token;
    let res: Response;
    try {
      res = await fetch(this.apiBase() + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, navigator.onLine === false ? 'You are offline' : 'Cannot reach your hub');
    }
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const msg = (data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : '') || `Request failed (${res.status})`;
      if (res.status === 401 && opts.auth !== false && this.token) {
        this.toast('urgent', 'This device was signed out by the hub.');
        this.signOut();
      }
      throw new ApiError(res.status, msg);
    }
    return data as T;
  }

  // ─────────────── WebSocket ───────────────

  /** WebSocket URL with a one-time ticket: the device token itself never goes in a URL. */
  wsUrl(ticket: string) {
    const base = this.hubUrl
      ? this.hubUrl.replace(/^http/, 'ws')
      : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    return `${base}/ws?ticket=${encodeURIComponent(ticket)}`;
  }

  async connect() {
    if (!this.token || this.demo || this.#ws || this.#connecting) return;
    clearTimeout(this.#retryTimer);
    this.conn = this.#retry === 0 ? 'connecting' : 'reconnecting';
    this.#connecting = true;
    let ws: WebSocket;
    try {
      // A 401 here signs the device out (api() handles it); anything else retries with backoff.
      const { ticket } = await this.api<{ ticket: string }>('POST', '/ws/ticket');
      if (!this.token || this.#ws) return;
      ws = new WebSocket(this.wsUrl(ticket));
    } catch {
      if (this.token) this.#scheduleReconnect();
      return;
    } finally {
      this.#connecting = false;
    }
    this.#ws = ws;
    ws.onopen = () => {
      this.#retry = 0;
      this.#lastMsg = Date.now();
      this.conn = 'live';
      clearInterval(this.#pingTimer);
      this.#pingTimer = setInterval(() => {
        // Half-open sockets (Doze, Wi-Fi roaming, NAT drops) never error: notice the silence instead.
        if (Date.now() - this.#lastMsg > STALE_MS) this.#dropSocket(true);
        else this.send({ t: 'ping', at: Date.now() });
      }, 20_000);
      for (const id of this.#sessionSubs.keys()) this.send({ t: 'subscribe.session', sessionId: id });
      void this.#replayOutbox();
    };
    ws.onmessage = (ev) => {
      this.#lastMsg = Date.now();
      let msg: ServerMsg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '') as ServerMsg;
      } catch {
        return;
      }
      this.handle(msg);
    };
    ws.onclose = (ev) => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      clearInterval(this.#pingTimer);
      if (ev.code === 4401 || ev.code === 4001) {
        this.toast('urgent', 'This device was signed out by the hub.');
        this.signOut();
        return;
      }
      this.#scheduleReconnect();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  disconnect() {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#probeTimer);
    clearInterval(this.#pingTimer);
    const ws = this.#ws;
    this.#ws = null;
    this.#retry = 0;
    if (ws) {
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
    this.conn = 'offline';
  }

  #scheduleReconnect() {
    if (!this.token || this.demo) return;
    this.#retry++;
    this.conn = navigator.onLine === false ? 'offline' : 'reconnecting';
    const base = Math.min(30_000, 1000 * 2 ** Math.min(this.#retry - 1, 5));
    const delay = base * (0.75 + Math.random() * 0.5);
    clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(() => void this.connect(), delay);
    // After a few failures, check whether the token itself was revoked (REST 401 → sign out).
    if (this.#retry === 3) void this.api('GET', '/me').catch(() => {});
  }

  /** Closes the current socket without waiting for the browser to notice it is dead. */
  #dropSocket(reconnect: boolean) {
    const ws = this.#ws;
    clearTimeout(this.#probeTimer);
    clearInterval(this.#pingTimer);
    if (!ws) return;
    this.#ws = null;
    ws.onclose = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {
      /* already closed */
    }
    if (reconnect) this.#scheduleReconnect();
  }

  /**
   * Reconnect now (network back / tab visible) instead of waiting for the backoff timer. If a socket
   * exists it may be stale (the tablet slept): ping it and drop it unless the hub answers quickly.
   */
  #kick() {
    if (!this.token || this.demo) return;
    const ws = this.#ws;
    if (ws) {
      if (ws.readyState !== WebSocket.OPEN) return;
      const since = Date.now();
      this.send({ t: 'ping', at: since });
      clearTimeout(this.#probeTimer);
      this.#probeTimer = setTimeout(() => {
        if (this.#ws === ws && this.#lastMsg < since) {
          this.#retry = 0;
          this.#dropSocket(true);
        }
      }, PROBE_MS);
      return;
    }
    this.#retry = Math.min(this.#retry, 1);
    void this.connect();
  }

  send(msg: ClientMsg) {
    if (this.#ws && this.#ws.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(msg));
  }

  handle(msg: ServerMsg) {
    switch (msg.t) {
      case 'hello': {
        const { userId, deviceId, version, mockAI, serverTime } = msg;
        this.hello = { userId, deviceId, version, mockAI, serverTime };
        lsSet(LS.hello, JSON.stringify(this.hello));
        return;
      }
      case 'session.log': {
        const subs = this.#sessionSubs.get(msg.line.sessionId);
        if (subs) for (const fn of subs) fn(msg.line);
        return;
      }
      case 'error':
        this.toast('warn', msg.message);
        return;
      case 'pong':
      case 'helper.request':
        return;
      case 'command.delta': {
        // Tokens arrive far faster than frames: coalesce them and apply once per animation frame.
        this.#deltas.set(msg.id, (this.#deltas.get(msg.id) ?? '') + msg.text);
        if (!this.#deltaRaf) this.#deltaRaf = requestAnimationFrame(() => this.#flushDeltas());
        return;
      }
      default: {
        // Keep stream order: buffered tokens land before any later command update or snapshot.
        if (this.#deltas.size && (msg.t === 'snapshot' || ('c' in msg && msg.c === 'commands'))) this.#flushDeltas();
        // A brand-new unread notice → in-app toast (Web Push covers the app-closed case).
        if (msg.t === 'upsert' && msg.c === 'notices' && !this.db.notices[msg.item.id]) {
          const n = msg.item as Notice;
          if (!n.read && Date.now() - Date.parse(n.createdAt) < 120_000) {
            const href = n.href;
            this.toast(n.level, n.title, href ? { label: 'Open', run: () => router.go(href) } : undefined);
          }
        }
        let next: DB;
        if (msg.t === 'snapshot') {
          // Reuse unchanged items so kept-alive screens do not re-render everything on each reconnect,
          // and keep optimistic commands the hub has not acknowledged yet.
          next = mergeSnapshot(this.db, msg.data, (c, id) => c === 'commands' && id.startsWith('tmp-') && !this.aliases[id]);
          this.#liveInserts = 0;
        } else {
          next = applyMsg(this.db, msg);
          if (msg.t === 'upsert' && LIVE_CAPS[msg.c] && next !== this.db && ++this.#liveInserts >= 50) {
            this.#liveInserts = 0;
            next = pruneDB(next, LIVE_CAPS);
          }
        }
        if (msg.t === 'snapshot') this.hydrated = true;
        if (next !== this.db) {
          this.db = next;
          this.#schedulePersist();
        }
      }
    }
  }

  #flushDeltas() {
    cancelAnimationFrame(this.#deltaRaf);
    this.#deltaRaf = 0;
    let db = this.db;
    for (const [id, text] of this.#deltas) {
      const cmd = db.commands[id];
      if (cmd) db = patchItem(db, 'commands', id, { answer: (cmd.answer ?? '') + text });
    }
    this.#deltas.clear();
    if (db !== this.db) {
      this.db = db;
      this.#schedulePersist();
    }
  }

  /** Live session log. Returns an unsubscribe function. */
  subscribeSession(id: ID, fn: (line: SessionLogLine) => void): () => void {
    let set = this.#sessionSubs.get(id);
    if (!set) {
      set = new Set();
      this.#sessionSubs.set(id, set);
      this.send({ t: 'subscribe.session', sessionId: id });
    }
    set.add(fn);
    return () => {
      const s = this.#sessionSubs.get(id);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.#sessionSubs.delete(id);
        this.send({ t: 'unsubscribe.session', sessionId: id });
      }
    };
  }

  /** Used by demo mode to emit simulated session lines. */
  emitSessionLine(line: SessionLogLine) {
    this.handle({ t: 'session.log', line });
  }

  #schedulePersist() {
    if (this.demo) return;
    clearTimeout(this.#persistTimer);
    this.#persistTimer = setTimeout(() => {
      try {
        lsSet(LS.snap, JSON.stringify(trimForCache(this.db)));
      } catch {
        /* serialization of huge data: skip */
      }
    }, 1200);
  }

  // ─────────────── local mutations ───────────────

  get<C extends CollectionName>(c: C, id: ID): Collections[C] | undefined {
    return this.db[c][id] as Collections[C] | undefined;
  }

  put<C extends CollectionName>(c: C, item: Collections[C]) {
    this.db = upsert(this.db, c, item);
    this.#schedulePersist();
  }

  drop(c: CollectionName, id: ID) {
    this.db = removeItem(this.db, c, id);
    this.#schedulePersist();
  }

  /**
   * Optimistic update: patch locally right away, run the request, then reconcile with the
   * server's copy — or roll back and toast on failure.
   */
  async optimistic<C extends CollectionName, R = Collections[C]>(
    c: C,
    id: ID,
    patch: Partial<Collections[C]>,
    request: () => Promise<R>,
    errorText = 'Could not save change',
  ): Promise<R | undefined> {
    const before = this.db[c][id] as Collections[C] | undefined;
    if (before) this.db = patchItem(this.db, c, id, patch);
    try {
      const res = await request();
      if (res && typeof res === 'object' && (res as { id?: ID }).id === id) this.put(c, res as unknown as Collections[C]);
      return res;
    } catch (e) {
      if (before) this.db = upsert(this.db, c, before);
      this.toast('urgent', `${errorText}: ${(e as Error).message}`);
      return undefined;
    }
  }

  /**
   * Optimistic command: a card appears instantly, then is swapped for the hub's command. When the
   * hub cannot be reached it waits in a small outbox (localStorage) and is sent once back online.
   */
  async command(text: string): Promise<string> {
    const tmpId = 'tmp-' + Math.random().toString(36).slice(2, 10);
    this.put('commands', this.#tmpCommand(tmpId, text, new Date().toISOString()));
    void this.#post({ tmpId, text, at: new Date().toISOString() });
    return tmpId;
  }

  /** Sends a failed command again as a new card; returns the new temp id. */
  retryCommand(cmd: Command): Promise<string> {
    if (cmd.id.startsWith('tmp-')) {
      this.drop('commands', cmd.id);
      this.#setOutbox(this.#outbox.filter((q) => q.tmpId !== cmd.id));
    }
    return this.command(cmd.text);
  }

  #tmpCommand(tmpId: string, text: string, createdAt: string): Command {
    return { id: tmpId, userId: this.me?.user.id ?? '', text, state: 'queued', steps: [], answer: '', approvalIds: [], createdAt };
  }

  #putQueued(q: Queued) {
    const cur = this.db.commands[q.tmpId] ?? this.#tmpCommand(q.tmpId, q.text, q.at);
    this.put('commands', { ...cur, state: 'queued', steps: [{ at: new Date().toISOString(), kind: 'text', label: 'Offline — will send when the hub is reachable' }] });
  }

  #setOutbox(list: Queued[]) {
    this.#outbox = list;
    lsSet(LS.outbox, list.length ? JSON.stringify(list) : null);
  }

  async #post(q: Queued): Promise<void> {
    try {
      const cmd = await this.api<Command>('POST', '/command', { text: q.text });
      this.#setOutbox(this.#outbox.filter((x) => x.tmpId !== q.tmpId));
      this.aliases = { ...this.aliases, [q.tmpId]: cmd.id };
      this.drop('commands', q.tmpId);
      if (!this.db.commands[cmd.id]) this.put('commands', cmd);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) {
        if (!this.#outbox.some((x) => x.tmpId === q.tmpId)) this.#setOutbox([...this.#outbox, q]);
        this.#putQueued(q);
        return;
      }
      this.#setOutbox(this.#outbox.filter((x) => x.tmpId !== q.tmpId));
      // The card may have been dropped by a snapshot meanwhile: put the error back so it is not lost.
      const cur = this.db.commands[q.tmpId] ?? this.#tmpCommand(q.tmpId, q.text, q.at);
      this.put('commands', { ...cur, state: 'error', steps: [], answer: `Couldn't send: ${(e as Error).message}`, finishedAt: new Date().toISOString() });
    }
  }

  async #replayOutbox() {
    if (this.#replaying || !this.#outbox.length || this.demo || !this.token) return;
    this.#replaying = true;
    try {
      for (const q of [...this.#outbox]) {
        await this.#post(q);
        if (this.#outbox.some((x) => x.tmpId === q.tmpId)) break; // still offline
      }
    } finally {
      this.#replaying = false;
    }
  }

  resolveCommand(id: ID): Command | undefined {
    return this.db.commands[id] ?? this.db.commands[this.aliases[id] ?? ''];
  }

  // ─────────────── toasts ───────────────

  /** `ttlMs` 0 keeps the toast until dismissed. */
  toast(level: Toast['level'], text: string, action?: Toast['action'], ttlMs = action ? 6000 : 3800) {
    const id = ++this.#toastSeq;
    this.toasts = [...this.toasts.slice(-2), { id, level, text, action }];
    if (ttlMs > 0) setTimeout(() => this.dismissToast(id), ttlMs);
  }

  dismissToast(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
  }
}

export function applyTheme(t: ThemePref) {
  const root = document.documentElement;
  if (t === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', t);
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0d10' : '#f5f6f8');
}

export const store = new OrbitStore();

export type { AgencyEvent, AgentSession, Approval, Command, Device, InboxMessage, Notice, Reminder, RunSheetItem, Vendor };
