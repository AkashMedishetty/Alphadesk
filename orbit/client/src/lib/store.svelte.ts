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
import { applyMsg, emptyDB, fromSnapshot, patchItem, removeItem, trimForCache, upsert, type DB } from './sync.ts';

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
};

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

const byTime = <T>(key: (x: T) => string, dir = 1) => (a: T, b: T) => (Date.parse(key(a)) - Date.parse(key(b))) * dir;

class OrbitStore {
  db = $state.raw<DB>(emptyDB());
  conn = $state<ConnState>('offline');
  hello = $state.raw<Hello | null>(lsJSON<Hello>(LS.hello));
  token = $state<string | null>(lsGet(LS.token));
  hubUrl = $state<string>(lsGet(LS.hub) ?? '');
  me = $state.raw<{ user: User; device: Device } | null>(lsJSON(LS.me));
  theme = $state<ThemePref>((lsGet(LS.theme) as ThemePref) || 'system');
  demo = $state(false);
  /** Ticks every 15 s — drives clocks and relative times without per-component timers. */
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

  start() {
    if (this.#started) return;
    this.#started = true;
    setInterval(() => (this.now = Date.now()), 15_000);
    const demo = /[?&]demo\b/.test(location.search) || /[?&]demo\b/.test(location.hash);
    if (demo) {
      this.demo = true;
      this.token = 'demo';
      this.#demoReady = this.startDemo();
      return;
    }
    const cached = lsJSON<Snapshot>(LS.snap);
    if (cached && this.token) {
      this.db = fromSnapshot(cached);
      this.hydrated = true;
    }
    if (this.token) this.connect();
    addEventListener('online', () => this.#kick());
    addEventListener('offline', () => {
      if (this.conn !== 'live') this.conn = 'offline';
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.now = Date.now();
        this.#kick();
      }
    });
  }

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
    this.connect();
  }

  setHubUrl(url: string) {
    this.hubUrl = url.trim().replace(/\/+$/, '');
    lsSet(LS.hub, this.hubUrl || null);
    if (this.token && !this.demo) {
      this.disconnect();
      this.connect();
    }
  }

  signOut() {
    this.disconnect();
    this.token = null;
    this.me = null;
    this.hello = null;
    this.db = emptyDB();
    this.hydrated = false;
    for (const k of [LS.token, LS.snap, LS.me, LS.hello]) lsSet(k, null);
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

  wsUrl() {
    const base = this.hubUrl
      ? this.hubUrl.replace(/^http/, 'ws')
      : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    return `${base}/ws?token=${encodeURIComponent(this.token ?? '')}`;
  }

  connect() {
    if (!this.token || this.demo || this.#ws) return;
    clearTimeout(this.#retryTimer);
    this.conn = this.#retry === 0 ? 'connecting' : 'reconnecting';
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.wsUrl());
    } catch {
      this.#scheduleReconnect();
      return;
    }
    this.#ws = ws;
    ws.onopen = () => {
      this.#retry = 0;
      this.conn = 'live';
      clearInterval(this.#pingTimer);
      this.#pingTimer = setInterval(() => this.send({ t: 'ping', at: Date.now() }), 20_000);
      for (const id of this.#sessionSubs.keys()) this.send({ t: 'subscribe.session', sessionId: id });
    };
    ws.onmessage = (ev) => {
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
    this.#retryTimer = setTimeout(() => this.connect(), delay);
    // After a few failures, check whether the token itself was revoked (REST 401 → sign out).
    if (this.#retry === 3) void this.api('GET', '/me').catch(() => {});
  }

  /** Reconnect now (network back / tab visible) instead of waiting for the backoff timer. */
  #kick() {
    if (!this.token || this.demo || this.#ws) return;
    this.#retry = Math.min(this.#retry, 1);
    this.connect();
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
      default: {
        // A brand-new unread notice → in-app toast (Web Push covers the app-closed case).
        if (msg.t === 'upsert' && msg.c === 'notices' && !this.db.notices[msg.item.id]) {
          const n = msg.item as Notice;
          if (!n.read && Date.now() - Date.parse(n.createdAt) < 120_000) {
            const href = n.href;
            this.toast(n.level, n.title, href ? { label: 'Open', run: () => router.go(href) } : undefined);
          }
        }
        const next = applyMsg(this.db, msg);
        if (next !== this.db) {
          this.db = next;
          if (msg.t === 'snapshot') this.hydrated = true;
          this.#schedulePersist();
        }
      }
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

  /** Optimistic command: a card appears instantly, then is swapped for the hub's command. */
  async command(text: string): Promise<string> {
    const tmpId = 'tmp-' + Math.random().toString(36).slice(2, 10);
    const now = new Date().toISOString();
    this.put('commands', {
      id: tmpId,
      userId: this.me?.user.id ?? '',
      text,
      state: 'queued',
      steps: [],
      answer: '',
      approvalIds: [],
      createdAt: now,
    });
    void this.api<Command>('POST', '/command', { text })
      .then((cmd) => {
        this.aliases = { ...this.aliases, [tmpId]: cmd.id };
        this.drop('commands', tmpId);
        if (!this.db.commands[cmd.id]) this.put('commands', cmd);
      })
      .catch((e: Error) => {
        const cur = this.db.commands[tmpId];
        if (cur) this.put('commands', { ...cur, state: 'error', answer: `Couldn't send: ${e.message}`, finishedAt: new Date().toISOString() });
      });
    return tmpId;
  }

  resolveCommand(id: ID): Command | undefined {
    return this.db.commands[id] ?? this.db.commands[this.aliases[id] ?? ''];
  }

  // ─────────────── toasts ───────────────

  toast(level: Toast['level'], text: string, action?: Toast['action']) {
    const id = ++this.#toastSeq;
    this.toasts = [...this.toasts.slice(-2), { id, level, text, action }];
    setTimeout(() => this.dismissToast(id), action ? 6000 : 3800);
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
