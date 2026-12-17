/**
 * The narrow IMAP / SMTP surface the mail integration uses, and its real implementation on
 * `imapflow` (IMAP, with IDLE) and `nodemailer` (SMTP). Tests swap in an in-memory backend with the
 * same interface (test/mail-fakes.ts), so everything above this file is exercised without a server.
 *
 * Credentials never leave this file except to the server: both libraries run with logging off.
 */
import { ImapFlow, type FetchQueryObject, type ListResponse } from 'imapflow';
import nodemailer from 'nodemailer';
import type { Logger } from '../context.ts';

export interface ServerLogin {
  host: string;
  port: number;
  /** Implicit TLS. false = plain connection upgraded with STARTTLS when offered. */
  secure: boolean;
  user: string;
  pass: string;
}

export type FolderRole = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'all' | 'flagged';

export interface FolderInfo {
  path: string;
  name: string;
  /** IMAP special-use flag (\Sent, \Drafts…) when the server (or a well-known name) says so. */
  specialUse?: string;
  /** \Noselect folders only hold other folders. */
  selectable: boolean;
}

export interface FolderStatus {
  /** UIDVALIDITY as a string (it can exceed 2^53). */
  uidValidity: string;
  uidNext: number;
  messages: number;
  unseen?: number;
}

export interface FetchedMessage {
  uid: number;
  flags: string[];
  size?: number;
  internalDate?: Date;
  /** Raw RFC 822 source, possibly cut at `maxBytes` (see `truncated`). */
  source: Buffer;
  truncated: boolean;
}

export interface SearchQuery {
  since?: Date;
  /** Free text: matched against headers and body (IMAP TEXT). */
  text?: string;
  seen?: boolean;
}

export type ImapEvent = { type: 'exists' } | { type: 'flags'; uid: number; flags: string[] } | { type: 'expunge' } | { type: 'error'; error: Error };

export interface ImapApi {
  /** Opens (or reuses) the connection; throws on a refused login. */
  connect(): Promise<void>;
  close(): Promise<void>;
  folders(): Promise<FolderInfo[]>;
  status(path: string): Promise<FolderStatus>;
  /** UIDs matching the query, ascending. */
  search(path: string, q: SearchQuery): Promise<number[]>;
  /** Messages by UID (`uids`) or every UID ≥ `fromUid`. */
  fetch(path: string, which: { uids?: number[]; fromUid?: number }, opts?: { maxBytes?: number }): Promise<FetchedMessage[]>;
  flags(path: string, uids: number[]): Promise<Array<{ uid: number; flags: string[] }>>;
  setFlag(path: string, uids: number[], flag: string, on: boolean): Promise<void>;
  append(path: string, raw: Buffer, flags: string[]): Promise<void>;
  /** Push: keeps a second connection IDLE in `path` and reports changes. Returns a stop function. */
  watch(path: string, onEvent: (ev: ImapEvent) => void): () => void;
}

export interface SmtpApi {
  verify(): Promise<void>;
  /** Sends a pre-built RFC 822 message to the envelope recipients. */
  send(m: { raw: Buffer; from: string; to: string[] }): Promise<void>;
  close(): void;
}

export interface MailBackends {
  imap(login: ServerLogin, log: Logger): ImapApi;
  smtp(login: ServerLogin): SmtpApi;
}

const CONNECT_TIMEOUT_MS = 20_000;
const SOCKET_TIMEOUT_MS = 5 * 60_000;

/** Names some servers use for special folders without advertising SPECIAL-USE. */
const NAME_HINTS: Array<[RegExp, string]> = [
  [/^(inbox)$/i, '\\Inbox'],
  [/(^|[./])(sent|sent items|sent messages|sent mail|gesendet|envoyés)$/i, '\\Sent'],
  [/(^|[./])(drafts?|entwürfe|brouillons)$/i, '\\Drafts'],
  [/(^|[./])(trash|deleted items|deleted messages|bin|papierkorb|corbeille)$/i, '\\Trash'],
  [/(^|[./])(junk|spam|junk e-mail|bulk mail)$/i, '\\Junk'],
  [/(^|[./])(archive|archives)$/i, '\\Archive'],
];

export function guessSpecialUse(path: string): string | undefined {
  for (const [re, flag] of NAME_HINTS) if (re.test(path)) return flag;
  return undefined;
}

function toFolder(l: ListResponse): FolderInfo {
  const flags = [...(l.flags ?? new Set<string>())].map((f) => f.toLowerCase());
  return {
    path: l.path,
    name: l.name,
    specialUse: l.specialUse ?? (l.path.toUpperCase() === 'INBOX' ? '\\Inbox' : guessSpecialUse(l.path)),
    selectable: !flags.includes('\\noselect') && !flags.includes('\\nonexistent'),
  };
}

function uidSet(uids: number[]): string {
  return [...new Set(uids)].sort((a, b) => a - b).join(',');
}

/** imapflow over two connections: a worker for commands and (when watched) an IDLE watcher. */
export function imapFlowApi(login: ServerLogin, log: Logger): ImapApi {
  let worker: ImapFlow | undefined;
  let connecting: Promise<ImapFlow> | undefined;
  let closed = false;
  const stops = new Set<() => void>();

  const make = (idle: boolean) =>
    new ImapFlow({
      host: login.host,
      port: login.port,
      secure: login.secure,
      auth: { user: login.user, pass: login.pass },
      logger: false,
      disableAutoIdle: !idle,
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: SOCKET_TIMEOUT_MS,
      clientInfo: { name: 'Orbit' },
    });

  async function conn(): Promise<ImapFlow> {
    if (closed) throw new Error('Mail connection closed');
    if (worker?.usable) return worker;
    connecting ??= (async () => {
      const c = make(false);
      c.on('error', (err: Error) => log.warn('mail: IMAP connection error', { error: err.message }));
      await c.connect();
      worker = c;
      return c;
    })().finally(() => {
      connecting = undefined;
    });
    return connecting;
  }

  async function inBox<T>(path: string, fn: (c: ImapFlow) => Promise<T>): Promise<T> {
    const c = await conn();
    const lock = await c.getMailboxLock(path);
    try {
      return await fn(c);
    } finally {
      lock.release();
    }
  }

  async function fetchRange(c: ImapFlow, range: string, maxBytes?: number): Promise<FetchedMessage[]> {
    const query: FetchQueryObject = { uid: true, flags: true, size: true, internalDate: true, source: maxBytes ? { maxLength: maxBytes } : true };
    const out: FetchedMessage[] = [];
    for await (const m of c.fetch(range, query, { uid: true })) {
      const source = m.source ?? Buffer.alloc(0);
      out.push({
        uid: m.uid,
        flags: [...(m.flags ?? new Set<string>())],
        size: m.size,
        internalDate: m.internalDate instanceof Date ? m.internalDate : m.internalDate ? new Date(m.internalDate) : undefined,
        source,
        truncated: !!maxBytes && m.size !== undefined && m.size > source.length,
      });
    }
    return out;
  }

  return {
    async connect() {
      await conn();
    },
    async close() {
      closed = true;
      for (const stop of [...stops]) stop();
      const c = worker;
      worker = undefined;
      if (c?.usable) await c.logout().catch(() => c.close());
      else c?.close();
    },
    async folders() {
      const c = await conn();
      return (await c.list()).map(toFolder);
    },
    async status(path) {
      const c = await conn();
      const s = await c.status(path, { messages: true, uidNext: true, uidValidity: true, unseen: true });
      if (!s) throw new Error(`The folder "${path}" is not available`);
      return { uidValidity: String(s.uidValidity ?? '0'), uidNext: s.uidNext ?? 1, messages: s.messages ?? 0, unseen: s.unseen };
    },
    async search(path, q) {
      return inBox(path, async (c) => {
        const query: Record<string, unknown> = {};
        if (q.since) query.since = q.since;
        if (q.text) query.text = q.text;
        if (q.seen !== undefined) query.seen = q.seen;
        if (Object.keys(query).length === 0) query.all = true;
        const res = await c.search(query, { uid: true });
        return Array.isArray(res) ? [...res].sort((a, b) => a - b) : [];
      });
    },
    async fetch(path, which, opts = {}) {
      const range = which.uids ? uidSet(which.uids) : which.fromUid !== undefined ? `${Math.max(1, which.fromUid)}:*` : '';
      if (!range) return [];
      return inBox(path, (c) => fetchRange(c, range, opts.maxBytes));
    },
    async flags(path, uids) {
      if (uids.length === 0) return [];
      return inBox(path, async (c) => {
        const out: Array<{ uid: number; flags: string[] }> = [];
        for await (const m of c.fetch(uidSet(uids), { uid: true, flags: true }, { uid: true })) {
          out.push({ uid: m.uid, flags: [...(m.flags ?? new Set<string>())] });
        }
        return out;
      });
    },
    async setFlag(path, uids, flag, on) {
      if (uids.length === 0) return;
      await inBox(path, async (c) => {
        if (on) await c.messageFlagsAdd(uidSet(uids), [flag], { uid: true });
        else await c.messageFlagsRemove(uidSet(uids), [flag], { uid: true });
      });
    },
    async append(path, raw, flags) {
      const c = await conn();
      await c.append(path, raw, flags);
    },
    watch(path, onEvent) {
      let stopped = false;
      let client: ImapFlow | undefined;
      let retry = 0;
      let timer: NodeJS.Timeout | undefined;
      const start = async () => {
        if (stopped || closed) return;
        const c = make(true);
        client = c;
        c.on('exists', () => onEvent({ type: 'exists' }));
        c.on('expunge', () => onEvent({ type: 'expunge' }));
        c.on('flags', (ev: { uid?: number; flags?: Set<string> }) => {
          if (typeof ev.uid === 'number') onEvent({ type: 'flags', uid: ev.uid, flags: [...(ev.flags ?? new Set<string>())] });
        });
        c.on('error', (err: Error) => onEvent({ type: 'error', error: err }));
        c.on('close', () => {
          if (stopped || closed) return;
          const delay = Math.min(5 * 60_000, 2_000 * 2 ** Math.min(retry++, 7));
          timer = setTimeout(() => void start(), delay);
          timer.unref?.();
        });
        try {
          await c.connect();
          await c.mailboxOpen(path, { readOnly: true });
          retry = 0;
        } catch (err) {
          onEvent({ type: 'error', error: err instanceof Error ? err : new Error(String(err)) });
          c.close(); // 'close' schedules the retry
        }
      };
      void start();
      const stop = () => {
        stopped = true;
        stops.delete(stop);
        if (timer) clearTimeout(timer);
        const c = client;
        client = undefined;
        if (c?.usable) void c.logout().catch(() => c.close());
        else c?.close();
      };
      stops.add(stop);
      return stop;
    },
  };
}

export function nodemailerSmtp(login: ServerLogin): SmtpApi {
  const transport = nodemailer.createTransport({
    host: login.host,
    port: login.port,
    secure: login.secure,
    requireTLS: !login.secure, // never send credentials over a plain connection
    auth: { user: login.user, pass: login.pass },
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: 60_000,
    logger: false,
    debug: false,
  });
  return {
    async verify() {
      await transport.verify();
    },
    async send(m) {
      await transport.sendMail({ envelope: { from: m.from, to: m.to }, raw: m.raw });
    },
    close() {
      transport.close();
    },
  };
}

export const realBackends: MailBackends = { imap: imapFlowApi, smtp: nodemailerSmtp };
