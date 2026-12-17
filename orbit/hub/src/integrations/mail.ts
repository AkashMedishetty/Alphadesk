/**
 * Mail over IMAP + SMTP — any provider (Google Workspace / Gmail with an app password, Microsoft 365,
 * Zoho, cPanel hosting…).
 *
 * - Account: from env (ORBIT_MAIL_*, see core/config.ts) or set on a device by the owner
 *   (PUT /api/mail/account). The device-set account is stored in `<dataDir>/mail-account.json`
 *   (mode 0600) and wins over env. Passwords are never returned, logged or put in error messages.
 * - Sync: INBOX and Sent → the `inbox` collection as channel 'email' (deduped by Message-ID in
 *   `externalId`, threaded by References / In-Reply-To or, for "Re:" mail without them, by subject +
 *   participants). IDLE pushes new mail; a poll is the backstop. New unread inbound mail goes to AI
 *   triage like every other channel. Read state mirrors both ways (\Seen).
 * - Sending: never direct. POST /api/mail/compose creates a 'send_email' Approval; the AI executor
 *   calls `api.sendMail` only after a human approves (SPEC hard rule 1).
 * - Reading: full bodies on demand (GET /api/mail/messages/:ref), HTML rebuilt into a small safe
 *   rich-text subset, attachments streamed or handed out through one-time download links.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { simpleParser, type AddressObject, type Attachment, type ParsedMail } from 'mailparser';
import MailComposer from 'nodemailer/lib/mail-composer';
import { z } from 'zod';
import type { ID, InboxMessage } from '../../../shared/protocol.ts';
import type { HubContext, IntegrationRegistry, MailServerConfig } from '../context.ts';
import { HttpError } from '../util/errors.ts';
import { errorMessage, redact } from './http.ts';
import { findVendorByEmail, soleUpcomingEventFor } from './linking.ts';
import { realBackends, type FetchedMessage, type FolderInfo, type FolderRole, type FolderStatus, type ImapApi, type MailBackends, type ServerLogin, type SmtpApi } from './mail-backend.ts';
import {
  addressesIn,
  formatAddr,
  isEmail,
  isReplySubject,
  normMessageId,
  normSubject,
  parseIdList,
  parseRecipients,
  richToPlain,
  safeFilename,
  sanitizeHtml,
  subjectThreadKey,
  threadKeyFromId,
  type Addr,
} from './mail-content.ts';

type EmailApi = NonNullable<IntegrationRegistry['email']>;

export const ACCOUNT_FILE = 'mail-account.json';
export const MAIL_POLL_MS = 3 * 60_000;
const INITIAL_DAYS = 14;
const INITIAL_MAX = 60;
const INCREMENTAL_MAX = 300;
/** Bytes fetched per message while syncing (headers + text; big attachments are fetched on open). */
const SYNC_MAX_BYTES = 384 * 1024;
const HEADER_MAX_BYTES = 24 * 1024;
const MAX_BODY = 10_000;
const MAX_FORWARD_BYTES = 20 * 1024 * 1024;
const FLAG_REFRESH = 300;
const INDEX_CAP = 3000;
const TICKET_TTL_MS = 60_000;
const CACHE_ENTRIES = 6;
const TRIAGE_WINDOW_MS = 24 * 3600_000;

export type ProviderId = 'gmail' | 'microsoft365' | 'zoho' | 'other';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  imap: { host: string; port: number; secure: boolean };
  smtp: { host: string; port: number; secure: boolean };
  help: string;
}

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'gmail',
    name: 'Google Workspace or Gmail',
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    help: 'Google needs an app password, not your normal password. Turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords and paste the 16 letters here.',
  },
  {
    id: 'microsoft365',
    name: 'Microsoft 365 or Outlook',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    help: 'Your Microsoft 365 admin has to allow IMAP and authenticated SMTP for this mailbox. With 2-step verification on, create an app password in your account security settings and use it here.',
  },
  {
    id: 'zoho',
    name: 'Zoho Mail',
    imap: { host: 'imap.zoho.com', port: 993, secure: true },
    smtp: { host: 'smtp.zoho.com', port: 465, secure: true },
    help: 'Turn on IMAP access in Zoho Mail settings. With two-factor sign-in, create an app-specific password. Accounts hosted in India use imap.zoho.in and smtp.zoho.in.',
  },
  {
    id: 'other',
    name: 'Other mail host',
    imap: { host: '', port: 993, secure: true },
    smtp: { host: '', port: 465, secure: true },
    help: 'Use the IMAP and SMTP details from your mail host. For cPanel hosting that is usually mail.yourdomain.com, ports 993 and 465, and your full email address as the user name.',
  },
];

export interface MailAccount {
  provider: ProviderId;
  email: string;
  name?: string;
  imap: ServerLogin;
  smtp: ServerLogin;
  savedAt?: string;
}

export type MailSource = 'device' | 'env';

export interface MailStatus {
  configured: boolean;
  source?: MailSource;
  email?: string;
  name?: string;
  provider?: ProviderId;
  state: 'off' | 'connecting' | 'connected' | 'error';
  error?: string;
  lastSyncAt?: string;
  folders?: { inbox?: string; sent?: string; drafts?: string };
}

/** Where a message lives on the server. */
export interface MailLoc {
  path: string;
  uidValidity: string;
  uid: number;
}

/** Per-message mail state not in InboxMessage (kv `mail:meta:<inboxId>`). */
export interface MailMeta {
  locs: MailLoc[];
  messageId?: string;
  references: string[];
  replyTo?: string;
}

export interface MailHeader {
  ref: string;
  id?: ID;
  uid: number;
  folder: string;
  from: string;
  to?: string;
  subject: string;
  date: string;
  read: boolean;
  flagged: boolean;
  snippet: string;
  attachments: number;
}

export interface MailModuleOptions {
  backends?: MailBackends;
  pollMs?: number;
  /** Debounce for IDLE "new mail" pushes (default 1.5 s). */
  pushDebounceMs?: number;
  /** Delay before checking whether the server filed a sent copy itself (default 5 s). */
  sentCheckDelayMs?: number;
}

export interface MailModule {
  api: EmailApi & { sendMail: NonNullable<EmailApi['sendMail']>; setRead: NonNullable<EmailApi['setRead']> };
  configured(): boolean;
  status(): MailStatus;
  /** Values to redact from logs (current passwords). */
  secrets(): string[];
  start(): Promise<void>;
  stop(): Promise<void>;
  /** One sync of INBOX + Sent; returns the new inbox ids. */
  syncNow(): Promise<ID[]>;
  registerRoutes(app: FastifyInstance): Promise<void>;
  /** For tests: waits for background work (sent-copy filing). */
  idle(): Promise<void>;
}

// ───────────────────────────── helpers ─────────────────────────────

function addrList(v: AddressObject | AddressObject[] | undefined): Addr[] {
  const objs = Array.isArray(v) ? v : v ? [v] : [];
  const out: Addr[] = [];
  for (const o of objs) {
    for (const a of o.value ?? []) {
      const members = a.group?.length ? a.group : [a];
      for (const m of members) if (m.address) out.push({ name: m.name || undefined, address: m.address });
    }
  }
  return out;
}

function addrText(v: AddressObject | AddressObject[] | undefined): string | undefined {
  const list = addrList(v);
  return list.length ? list.map(formatAddr).join(', ') : undefined;
}

function shownAttachments(atts: Attachment[]): Array<{ index: number; a: Attachment }> {
  return atts.map((a, index) => ({ index, a })).filter(({ a }) => !(a.related && a.contentDisposition !== 'attachment'));
}

function plainBody(p: ParsedMail): string {
  let body = (p.text ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // mailparser leaves `text` empty for HTML-only mail with attachments: derive it from the safe rich text.
  if (!body && typeof p.html === 'string') body = richToPlain(sanitizeHtml(p.html));
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n…`;
  return body;
}

function b64url(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64url');
}

/** A message that is not (or not yet) in the inbox collection: "f_" + base64url([path, uidValidity, uid]). */
export function folderRef(loc: MailLoc): string {
  return `f_${b64url(JSON.stringify([loc.path, loc.uidValidity, loc.uid]))}`;
}

function parseFolderRef(ref: string): MailLoc | undefined {
  if (!ref.startsWith('f_')) return undefined;
  try {
    const v = JSON.parse(Buffer.from(ref.slice(2), 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(v) || v.length !== 3) return undefined;
    const [path, uidValidity, uid] = v as [unknown, unknown, unknown];
    if (typeof path !== 'string' || !path || path.length > 500 || typeof uidValidity !== 'string' || typeof uid !== 'number' || !Number.isInteger(uid) || uid < 1) {
      return undefined;
    }
    return { path, uidValidity, uid };
  } catch {
    return undefined;
  }
}

/** Calm, secret-free explanation of a connection / login failure. */
export function friendlyMailError(err: unknown, login?: Pick<ServerLogin, 'host' | 'port'>, secrets: string[] = []): string {
  const e = err as { authenticationFailed?: boolean; code?: string; responseCode?: number; message?: string; responseText?: string };
  const msg = `${e?.message ?? ''} ${e?.responseText ?? ''}`;
  const where = login ? `${login.host}:${login.port}` : 'the mail server';
  if (e?.authenticationFailed || e?.code === 'EAUTH' || e?.responseCode === 535 || e?.responseCode === 534 || /AUTHENTICATIONFAILED|invalid credentials|authentication failed|login failed|LOGIN failed|Username and Password not accepted/i.test(msg)) {
    return 'The mail server did not accept the sign-in. Check the email address and the app password.';
  }
  if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_AGAIN') return `Cannot find the server ${login?.host ?? ''}. Check the host name.`.replace(' .', '.');
  if (e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNRESET' || e?.code === 'ESOCKET' || /timed? ?out/i.test(msg)) {
    return `Cannot reach ${where}. Check the host, port and security setting.`;
  }
  if (/certificate|self[- ]signed|TLS|SSL/i.test(msg)) return `The secure connection to ${where} failed. Check the port and security setting.`;
  return redact(`The mail server said: ${(e?.message ?? String(err)).slice(0, 200)}`, secrets);
}

function envAccount(cfg: MailServerConfig): MailAccount {
  let parsed: Addr[] = [];
  try {
    parsed = parseRecipients(cfg.from);
  } catch {
    parsed = [];
  }
  const email = parsed[0]?.address ?? (isEmail(cfg.imap.user) ? cfg.imap.user : cfg.from);
  return { provider: 'other', email, name: parsed[0]?.name, imap: { ...cfg.imap }, smtp: { ...cfg.smtp } };
}

const loginSchema = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/, 'host must be a host name'),
  port: z.coerce.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().trim().max(320).optional(),
  password: z.string().max(1000).optional(),
});

export const accountBody = z.object({
  provider: z.enum(['gmail', 'microsoft365', 'zoho', 'other']).default('other'),
  email: z.string().trim().max(320).refine(isEmail, 'email: not an email address'),
  name: z.string().trim().max(120).optional(),
  /** Used for both IMAP and SMTP unless a server block has its own. Omit to keep the saved one. */
  password: z.string().max(1000).optional(),
  imap: loginSchema.partial({ host: true, port: true, secure: true }).optional(),
  smtp: loginSchema.partial({ host: true, port: true, secure: true }).optional(),
  verify: z.boolean().optional(),
});

export const composeBody = z.object({
  mode: z.enum(['new', 'reply', 'replyAll', 'forward']).default('new'),
  to: z.string().trim().min(3).max(4000),
  cc: z.string().trim().max(4000).optional(),
  subject: z.string().max(500).default(''),
  body: z.string().max(200_000).default(''),
  /** Inbox id of the message being answered. */
  inReplyTo: z.string().trim().max(120).optional(),
  /** Message ref whose attachments go along (forward). */
  forwardOf: z.string().trim().max(1000).optional(),
});

function zodMessage(err: z.ZodError): string {
  return err.issues
    .slice(0, 3)
    .map((i) => (i.path.length && !i.message.startsWith(`${i.path.join('.')}:`) ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ');
}

function parseBody<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const res = schema.safeParse(data ?? {});
  if (!res.success) throw new HttpError(400, zodMessage(res.error));
  return res.data;
}

type AuthedRequest = FastifyRequest & { auth?: { user: { id: string; role: string } } };

function role(req: FastifyRequest): string {
  const r = (req as AuthedRequest).auth?.user.role;
  if (!r) throw new HttpError(401, 'Not authenticated');
  return r;
}

function requireOwner(req: FastifyRequest): void {
  if (role(req) !== 'owner') throw new HttpError(403, 'Only an owner can change the mail account');
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// ───────────────────────────── module ─────────────────────────────

export function createMail(ctx: HubContext, onInbound: (id: ID) => void, opts: MailModuleOptions = {}): MailModule {
  const backends = opts.backends ?? realBackends;
  const pollMs = opts.pollMs ?? MAIL_POLL_MS;
  const file = join(ctx.config.dataDir, ACCOUNT_FILE);
  const store = ctx.store;
  const log = ctx.log;

  let account: MailAccount | undefined;
  let source: MailSource | undefined;
  let imap: ImapApi | undefined;
  let smtp: SmtpApi | undefined;
  let folders: FolderInfo[] = [];
  let state: MailStatus['state'] = 'off';
  let lastError: string | undefined;
  let lastSyncAt: string | undefined;
  let running = false;
  let pollTimer: NodeJS.Timeout | undefined;
  let pushTimer: NodeJS.Timeout | undefined;
  let stopWatch: (() => void) | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  let generation = 0;
  const background = new Set<Promise<unknown>>();
  const cache = new Map<string, ParsedMail>();
  const tickets = new Map<string, { ref: string; index: number; expires: number }>();
  const statusCache = new Map<string, { at: number; st: FolderStatus }>();

  // ── account storage ──
  function readStored(): MailAccount | undefined {
    if (!existsSync(file)) return undefined;
    try {
      const v = JSON.parse(readFileSync(file, 'utf8')) as MailAccount;
      if (v && typeof v.email === 'string' && v.imap?.host && v.smtp?.host) return v;
    } catch (err) {
      log.warn('mail: the saved mail account could not be read', { error: errorMessage(err) });
    }
    return undefined;
  }

  function writeStored(a: MailAccount): void {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(a), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  }

  function resolveAccount(): void {
    const stored = readStored();
    if (stored) {
      account = stored;
      source = 'device';
    } else if (ctx.config.mail) {
      account = envAccount(ctx.config.mail);
      source = 'env';
    } else {
      account = undefined;
      source = undefined;
    }
  }
  resolveAccount();

  const secrets = (): string[] => [account?.imap.pass, account?.smtp.pass].filter((s): s is string => !!s && s.length >= 4);
  const acctKey = () => (account?.email ?? '').toLowerCase();
  const own = () => (account?.email ?? '').toLowerCase();

  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  }

  function track<T>(p: Promise<T>): void {
    background.add(p);
    void p.finally(() => background.delete(p)).catch(() => undefined);
  }

  // ── folders ──
  function folderFor(r: FolderRole): FolderInfo | undefined {
    if (r === 'inbox') return folders.find((f) => f.path.toUpperCase() === 'INBOX') ?? { path: 'INBOX', name: 'Inbox', selectable: true, specialUse: '\\Inbox' };
    const flag = `\\${r[0].toUpperCase()}${r.slice(1)}`;
    return folders.find((f) => f.selectable && f.specialUse?.toLowerCase() === flag.toLowerCase());
  }

  function roleOf(f: FolderInfo): FolderRole | undefined {
    if (f.path.toUpperCase() === 'INBOX') return 'inbox';
    const s = f.specialUse?.replace('\\', '').toLowerCase();
    return s && ['sent', 'drafts', 'trash', 'junk', 'archive', 'all', 'flagged'].includes(s) ? (s as FolderRole) : undefined;
  }

  async function loadFolders(api: ImapApi): Promise<void> {
    folders = await api.folders();
  }

  async function folderStatus(path: string, maxAgeMs = 30_000): Promise<FolderStatus> {
    const hit = statusCache.get(path);
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.st;
    const st = await need().status(path);
    statusCache.set(path, { at: Date.now(), st });
    return st;
  }

  function need(): ImapApi {
    if (!account) throw new HttpError(409, 'No mail account is set up on this hub');
    if (!imap) imap = backends.imap(account.imap, log);
    return imap;
  }

  function needSmtp(): SmtpApi {
    if (!account) throw new Error('No mail account is set up on this hub');
    if (!smtp) smtp = backends.smtp(account.smtp);
    return smtp;
  }

  // ── meta + uid index ──
  const metaKey = (id: ID) => `mail:meta:${id}`;
  const getMeta = (id: ID) => store.kv.get<MailMeta>(metaKey(id));
  const indexKey = (path: string) => `mail:index:${acctKey()}:${path}`;
  type UidIndex = { uidValidity: string; map: Record<string, ID> };

  function addLoc(id: ID, loc: MailLoc, extra: Partial<MailMeta> = {}): void {
    const cur = getMeta(id) ?? { locs: [], references: [] };
    const locs = cur.locs.filter((l) => !(l.path === loc.path && l.uidValidity === loc.uidValidity && l.uid === loc.uid));
    locs.push(loc);
    store.kv.set<MailMeta>(metaKey(id), {
      ...cur,
      ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)),
      references: extra.references?.length ? extra.references : cur.references,
      locs: locs.slice(-4),
    });
    const ik = indexKey(loc.path);
    let idx = store.kv.get<UidIndex>(ik);
    if (!idx || idx.uidValidity !== loc.uidValidity) idx = { uidValidity: loc.uidValidity, map: {} };
    idx.map[String(loc.uid)] = id;
    const keys = Object.keys(idx.map);
    if (keys.length > INDEX_CAP) {
      for (const k of keys.map(Number).sort((a, b) => a - b).slice(0, keys.length - INDEX_CAP)) delete idx.map[String(k)];
    }
    store.kv.set(ik, idx);
  }

  function idForUid(path: string, uid: number): ID | undefined {
    return store.kv.get<UidIndex>(indexKey(path))?.map[String(uid)];
  }

  function byExternalId(externalId: string): InboxMessage | undefined {
    return store.list('inbox', { channel: 'email', externalId })[0];
  }

  // ── threading ──
  function threadFor(p: ParsedMail, messageId: string | undefined, participants: string[]): string {
    const chain = [...parseIdList(p.references), ...parseIdList(p.inReplyTo)].filter((id) => id !== messageId);
    if (chain.length) {
      for (const id of [...chain].reverse()) {
        const parent = byExternalId(id);
        if (parent) return parent.threadKey;
      }
      return threadKeyFromId(chain[0]);
    }
    if (isReplySubject(p.subject)) {
      const ns = normSubject(p.subject);
      const people = new Set(participants);
      const since = ctx.now().getTime() - 60 * 86_400_000;
      const match = store
        .list('inbox', { channel: 'email' })
        .filter((m) => Date.parse(m.receivedAt) >= since && ns && normSubject(m.subject) === ns)
        .filter((m) => [...addressesIn(m.from), ...addressesIn(m.to), ...addressesIn(m.cc)].some((a) => people.has(a)))
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))[0];
      if (match) return match.threadKey;
    }
    return messageId ? threadKeyFromId(messageId) : subjectThreadKey(p.subject, participants);
  }

  // ── ingest ──
  async function parse(source: Buffer): Promise<ParsedMail> {
    return simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, keepCidLinks: true, maxHtmlLengthToParse: 2_000_000 });
  }

  function ingest(p: ParsedMail, folder: { path: string; role: 'inbox' | 'sent' }, m: FetchedMessage, st: FolderStatus): { id: ID; isNew: boolean; inbound: boolean; read: boolean; receivedAt: string } {
    const messageId = normMessageId(p.messageId);
    const loc: MailLoc = { path: folder.path, uidValidity: st.uidValidity, uid: m.uid };
    const externalId = messageId ?? `imap:${folder.path}:${st.uidValidity}:${m.uid}`;
    const references = [...parseIdList(p.references), ...parseIdList(p.inReplyTo)].filter((id, i, a) => a.indexOf(id) === i && id !== messageId);
    const replyTo = addrText(p.replyTo);
    const existing = byExternalId(externalId);
    if (existing) {
      // Same Message-ID seen before (the other folder, or our own recorded send): remember where it lives.
      addLoc(existing.id, loc, { messageId, references, replyTo });
      return { id: existing.id, isNew: false, inbound: existing.direction === 'in', read: existing.read, receivedAt: existing.receivedAt };
    }
    const fromList = addrList(p.from);
    const from = fromList.length ? formatAddr(fromList[0]) : '(unknown sender)';
    const to = addrText(p.to);
    const cc = addrText(p.cc);
    const fromSelf = fromList.some((a) => a.address.toLowerCase() === own());
    const direction: InboxMessage['direction'] = folder.role === 'sent' || (fromSelf && !addressesIn(to).includes(own())) ? 'out' : 'in';
    let body = plainBody(p);
    if (!body && m.truncated) body = '(This message is large. Open it to read it.)';
    const participants = [...addressesIn(from), ...addressesIn(to), ...addressesIn(cc)].filter((a) => a !== own());
    const threadKey = threadFor(p, messageId, participants);
    const when = folder.role === 'inbox' ? (m.internalDate ?? p.date) : (p.date ?? m.internalDate);
    const receivedAt = when && Number.isFinite(when.getTime()) ? when.toISOString() : ctx.now().toISOString();
    const counterpart = direction === 'in' ? from : (to ?? '');
    const vendor = findVendorByEmail(store, counterpart);
    const eventId = vendor ? soleUpcomingEventFor(store, vendor.id, ctx.now()) : undefined;
    const attachments = shownAttachments(p.attachments ?? []).length;
    const read = direction === 'out' || m.flags.includes('\\Seen');
    const stored = store.put('inbox', {
      channel: 'email',
      direction,
      from,
      to,
      cc,
      subject: p.subject || undefined,
      body,
      attachments: attachments || undefined,
      threadKey,
      vendorId: vendor?.id,
      eventId,
      read,
      receivedAt,
      externalId,
    });
    addLoc(stored.id, loc, { messageId, references, replyTo });
    return { id: stored.id, isNew: true, inbound: direction === 'in', read, receivedAt };
  }

  async function syncFolder(api: ImapApi, r: 'inbox' | 'sent'): Promise<ID[]> {
    const f = folderFor(r);
    if (!f) return [];
    const st = await api.status(f.path);
    statusCache.set(f.path, { at: Date.now(), st });
    const key = `mail:cursor:${acctKey()}:${f.path}`;
    const cur = store.kv.get<{ uidValidity: string; lastUid: number }>(key);
    const initial = !cur || cur.uidValidity !== st.uidValidity;
    let fetched: FetchedMessage[] = [];
    if (initial) {
      const since = new Date(ctx.now().getTime() - INITIAL_DAYS * 86_400_000);
      const uids = (await api.search(f.path, { since })).slice(-INITIAL_MAX);
      if (uids.length) fetched = await api.fetch(f.path, { uids }, { maxBytes: SYNC_MAX_BYTES });
    } else if (st.uidNext > cur.lastUid + 1) {
      fetched = (await api.fetch(f.path, { fromUid: cur.lastUid + 1 }, { maxBytes: SYNC_MAX_BYTES })).filter((m) => m.uid > cur.lastUid);
    }
    fetched.sort((a, b) => a.uid - b.uid);
    if (fetched.length > INCREMENTAL_MAX) fetched = fetched.slice(-INCREMENTAL_MAX);
    const triage: ID[] = [];
    const created: ID[] = [];
    let lastUid = initial ? Math.max(0, st.uidNext - 1) : cur.lastUid;
    const recentCutoff = ctx.now().getTime() - TRIAGE_WINDOW_MS;
    for (const m of fetched) {
      lastUid = Math.max(lastUid, m.uid);
      try {
        const p = await parse(m.source);
        const res = ingest(p, { path: f.path, role: r }, m, st);
        if (!res.isNew) continue;
        created.push(res.id);
        if (r === 'inbox' && res.inbound && !res.read && (!initial || Date.parse(res.receivedAt) >= recentCutoff)) triage.push(res.id);
      } catch (err) {
        log.warn(`mail: skipped a message that could not be read (${f.path} #${m.uid})`, { error: errorMessage(err) });
      }
    }
    store.kv.set(key, { uidValidity: st.uidValidity, lastUid });
    for (const id of triage) onInbound(id);
    return created;
  }

  /** Server → Orbit read state for the most recent INBOX messages. */
  async function refreshFlags(api: ImapApi): Promise<void> {
    const f = folderFor('inbox');
    if (!f) return;
    const idx = store.kv.get<UidIndex>(indexKey(f.path));
    if (!idx) return;
    const uids = Object.keys(idx.map).map(Number).sort((a, b) => a - b).slice(-FLAG_REFRESH);
    if (!uids.length) return;
    for (const { uid, flags } of await api.flags(f.path, uids)) applyFlags(f.path, uid, flags);
  }

  function applyFlags(path: string, uid: number, flags: string[]): void {
    const id = idForUid(path, uid);
    const msg = id ? store.get('inbox', id) : undefined;
    if (!msg || msg.direction !== 'in') return;
    const read = flags.includes('\\Seen');
    if (msg.read !== read) store.patch('inbox', msg.id, { read });
  }

  async function syncOnce(): Promise<ID[]> {
    if (!account) return [];
    const gen = generation;
    const api = need();
    if (state !== 'connected') state = 'connecting';
    try {
      if (!folders.length) await loadFolders(api);
      const created = [...(await syncFolder(api, 'inbox')), ...(await syncFolder(api, 'sent'))];
      await refreshFlags(api);
      if (gen === generation) {
        state = 'connected';
        lastError = undefined;
        lastSyncAt = ctx.now().toISOString();
      }
      return created;
    } catch (err) {
      if (gen === generation) {
        state = 'error';
        lastError = friendlyMailError(err, account?.imap, secrets());
        log.warn(`mail: sync failed — ${lastError}`);
      }
      throw err;
    }
  }

  function syncNow(): Promise<ID[]> {
    return serial(syncOnce);
  }

  function schedulePoll(delay: number): void {
    if (!running || !account) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      void syncNow()
        .catch(() => undefined)
        .finally(() => schedulePoll(pollMs));
    }, delay);
    pollTimer.unref?.();
  }

  function startWatching(): void {
    if (!account || stopWatch) return;
    let warned = false;
    stopWatch = need().watch('INBOX', (ev) => {
      if (ev.type === 'exists') {
        if (pushTimer) clearTimeout(pushTimer);
        pushTimer = setTimeout(() => void syncNow().catch(() => undefined), opts.pushDebounceMs ?? 1500);
        pushTimer.unref?.();
      } else if (ev.type === 'flags') {
        applyFlags(folderFor('inbox')?.path ?? 'INBOX', ev.uid, ev.flags);
      } else if (ev.type === 'error' && !warned) {
        warned = true;
        log.warn(`mail: push connection problem — ${friendlyMailError(ev.error, account?.imap, secrets())}`);
      }
    });
  }

  async function teardown(): Promise<void> {
    generation++;
    if (pollTimer) clearTimeout(pollTimer);
    if (pushTimer) clearTimeout(pushTimer);
    pollTimer = pushTimer = undefined;
    stopWatch?.();
    stopWatch = undefined;
    const i = imap;
    imap = undefined;
    smtp?.close();
    smtp = undefined;
    folders = [];
    cache.clear();
    statusCache.clear();
    await i?.close().catch(() => undefined);
  }

  async function begin(): Promise<void> {
    if (!running || !account) {
      state = 'off';
      return;
    }
    state = 'connecting';
    startWatching();
    schedulePoll(0);
  }

  // ── full messages ──
  function locFor(ref: string): { loc?: MailLoc; msg?: InboxMessage } {
    const f = parseFolderRef(ref);
    if (f) return { loc: f, msg: undefined };
    const msg = store.get('inbox', ref);
    if (!msg || msg.channel !== 'email') throw new HttpError(404, 'Message not found');
    const meta = getMeta(msg.id);
    const inboxPath = folderFor('inbox')?.path;
    const loc = meta?.locs.find((l) => l.path === inboxPath) ?? meta?.locs[0];
    return { loc, msg };
  }

  async function loadParsed(loc: MailLoc): Promise<ParsedMail> {
    const key = `${acctKey()}|${loc.path}|${loc.uidValidity}|${loc.uid}`;
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const api = need();
    const st = await folderStatus(loc.path);
    if (st.uidValidity !== loc.uidValidity) throw new HttpError(404, 'This message is no longer on the mail server');
    const [m] = await api.fetch(loc.path, { uids: [loc.uid] });
    if (!m) throw new HttpError(404, 'This message is no longer on the mail server');
    const parsed = await parse(m.source);
    cache.set(key, parsed);
    while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    return parsed;
  }

  async function serverCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, friendlyMailError(err, account?.imap, secrets()));
    }
  }

  async function fullMessage(ref: string): Promise<Record<string, unknown>> {
    const { loc, msg } = locFor(ref);
    if (!loc) {
      // Recorded by Orbit only (e.g. a send before the Sent folder synced, or demo data).
      if (!msg) throw new HttpError(404, 'Message not found');
      return {
        ref,
        id: msg.id,
        folder: null,
        from: parseLoose(msg.from)[0] ?? { name: msg.from, address: '' },
        to: parseLoose(msg.to),
        cc: parseLoose(msg.cc),
        replyTo: [],
        subject: msg.subject ?? '',
        date: msg.receivedAt,
        messageId: msg.externalId && msg.externalId.includes('@') ? msg.externalId : null,
        text: msg.body,
        html: null,
        attachments: [],
        read: msg.read,
        threadKey: msg.threadKey,
        direction: msg.direction,
      };
    }
    const p = await serverCall(() => loadParsed(loc));
    const atts = shownAttachments(p.attachments ?? []);
    if (msg && (msg.attachments ?? 0) !== atts.length) store.patch('inbox', msg.id, { attachments: atts.length || undefined });
    const fromList = addrList(p.from);
    const html = typeof p.html === 'string' ? sanitizeHtml(p.html) : '';
    return {
      ref,
      id: msg?.id ?? byExternalId(normMessageId(p.messageId) ?? '\u0000')?.id ?? null,
      folder: loc.path,
      from: fromList[0] ?? null,
      to: addrList(p.to),
      cc: addrList(p.cc),
      replyTo: addrList(p.replyTo),
      subject: p.subject ?? '',
      date: (p.date ?? (msg ? new Date(msg.receivedAt) : ctx.now())).toISOString(),
      messageId: normMessageId(p.messageId) ?? null,
      text: (p.text ?? '').replace(/\r\n/g, '\n').trim() || (html ? richToPlain(html) : ''),
      html: html || null,
      attachments: atts.map(({ index, a }) => ({
        index,
        filename: safeFilename(a.filename, `attachment-${index + 1}`),
        contentType: a.contentType,
        size: a.size,
        inline: a.contentDisposition === 'inline',
      })),
      read: msg?.read ?? true,
      threadKey: msg?.threadKey ?? null,
      direction: msg?.direction ?? (fromList.some((a) => a.address.toLowerCase() === own()) ? 'out' : 'in'),
    };
  }

  function parseLoose(v: string | undefined): Addr[] {
    if (!v) return [];
    try {
      return parseRecipients(v);
    } catch {
      return addressesIn(v).map((address) => ({ address }));
    }
  }

  async function attachment(ref: string, index: number): Promise<{ a: Attachment }> {
    const { loc } = locFor(ref);
    if (!loc) throw new HttpError(404, 'Attachment not found');
    const p = await serverCall(() => loadParsed(loc));
    const a = shownAttachments(p.attachments ?? []).find((x) => x.index === index)?.a;
    if (!a) throw new HttpError(404, 'Attachment not found');
    return { a };
  }

  function sendFile(reply: FastifyReply, a: Attachment, index: number) {
    const name = safeFilename(a.filename, `attachment-${index + 1}`);
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return reply
      .header('content-type', a.contentType && /^[\w.+-]+\/[\w.+-]+$/.test(a.contentType) ? a.contentType : 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, no-store')
      .send(a.content);
  }

  // ── folder listings & search ──
  async function headers(path: string, uids: number[]): Promise<MailHeader[]> {
    if (!uids.length) return [];
    const api = need();
    const st = await folderStatus(path);
    const fetched = await api.fetch(path, { uids }, { maxBytes: HEADER_MAX_BYTES });
    const out: MailHeader[] = [];
    for (const m of fetched) {
      try {
        const p = await parse(m.source);
        const id = byExternalId(normMessageId(p.messageId) ?? `imap:${path}:${st.uidValidity}:${m.uid}`)?.id;
        const loc = { path, uidValidity: st.uidValidity, uid: m.uid };
        const fromList = addrList(p.from);
        out.push({
          ref: id ?? folderRef(loc),
          id,
          uid: m.uid,
          folder: path,
          from: fromList.length ? formatAddr(fromList[0]) : '(unknown sender)',
          to: addrText(p.to),
          subject: p.subject ?? '',
          date: (p.date ?? m.internalDate ?? ctx.now()).toISOString(),
          read: m.flags.includes('\\Seen'),
          flagged: m.flags.includes('\\Flagged'),
          snippet: plainBody(p).replace(/\s+/g, ' ').slice(0, 180),
          attachments: shownAttachments(p.attachments ?? []).length,
        });
      } catch (err) {
        log.warn(`mail: skipped an unreadable message in ${path}`, { error: errorMessage(err) });
      }
    }
    return out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  }

  async function listFolder(path: string, limit: number): Promise<MailHeader[]> {
    const api = need();
    const uids = await api.search(path, {});
    return headers(path, uids.slice(-limit));
  }

  async function search(query: string, path: string | undefined, limit: number): Promise<MailHeader[]> {
    const api = need();
    const paths = path ? [path] : [folderFor('inbox')?.path, folderFor('sent')?.path].filter((p): p is string => !!p);
    const all: MailHeader[] = [];
    for (const p of paths) {
      const uids = await api.search(p, { text: query });
      all.push(...(await headers(p, uids.slice(-limit))));
    }
    return all.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, limit);
  }

  // ── sending (approval executor only) ──
  function parentOf(inReplyTo: string | undefined): { messageId?: string; references: string[]; threadKey?: string } | undefined {
    if (!inReplyTo) return undefined;
    const msg = store.get('inbox', inReplyTo);
    if (msg) {
      const meta = getMeta(msg.id);
      const messageId = meta?.messageId ?? (msg.externalId?.includes('@') ? msg.externalId : undefined);
      return { messageId, references: meta?.references ?? [], threadKey: msg.threadKey };
    }
    const id = normMessageId(inReplyTo);
    if (id && id.includes('@')) return { messageId: id, references: [], threadKey: byExternalId(id)?.threadKey };
    return undefined;
  }

  async function fileSentCopy(raw: Buffer, messageId: string): Promise<void> {
    const delay = opts.sentCheckDelayMs ?? 5000;
    await new Promise((r) => setTimeout(r, delay).unref?.());
    if (!account || !imap) return;
    // Gmail, Microsoft 365 and Zoho file SMTP sends in Sent themselves (and Gmail's TEXT search does
    // not reliably match a Message-ID), so only other hosts get a copy from the hub.
    if (account.provider !== 'other' || /(^|\.)(gmail|googlemail|office365|outlook|zoho)\.com$/i.test(account.smtp.host)) return;
    const api = imap;
    if (!folders.length) await loadFolders(api);
    const sent = folderFor('sent');
    if (!sent) return;
    // Most other hosts do not file it; some do — look before adding a second copy.
    const found = await api.search(sent.path, { text: messageId, since: new Date(ctx.now().getTime() - 86_400_000) });
    if (found.length) return;
    await api.append(sent.path, raw, ['\\Seen']);
  }

  const sendMail: MailModule['api']['sendMail'] = async (m) => {
    if (!account) throw new Error('No mail account is set up on this hub');
    const to = parseRecipients(m.to);
    const cc = parseRecipients(m.cc);
    if (!to.length) throw new Error('Add at least one recipient');
    if (!m.body.trim() && !m.forwardOf) throw new Error('Email body is empty');
    const parent = parentOf(m.inReplyTo);
    const domain = account.email.split('@')[1] || 'orbit.local';
    const id = `${randomUUID()}@${domain}`;
    const references = parent?.messageId ? [...parent.references, parent.messageId].filter((r, i, a) => a.indexOf(r) === i).slice(-20) : [];
    let attachments: Array<{ filename: string; content: Buffer; contentType: string }> = [];
    if (m.forwardOf) {
      const { loc } = locFor(m.forwardOf);
      if (loc) {
        const p = await loadParsed(loc);
        let total = 0;
        attachments = shownAttachments(p.attachments ?? [])
          .filter(({ a }) => (total += a.size) <= MAX_FORWARD_BYTES)
          .map(({ a, index }) => ({ filename: safeFilename(a.filename, `attachment-${index + 1}`), content: a.content, contentType: a.contentType }));
      }
    }
    const from = { name: account.name, address: account.email };
    const raw = await new MailComposer({
      from: formatAddr(from),
      to: to.map(formatAddr),
      cc: cc.length ? cc.map(formatAddr) : undefined,
      subject: m.subject || '(no subject)',
      text: m.body,
      messageId: `<${id}>`,
      inReplyTo: parent?.messageId ? `<${parent.messageId}>` : undefined,
      references: references.length ? references.map((r) => `<${r}>`) : undefined,
      date: ctx.now(),
      attachments,
    })
      .compile()
      .build();
    try {
      await needSmtp().send({ raw, from: account.email, to: [...to, ...cc].map((a) => a.address) });
    } catch (err) {
      throw new Error(friendlyMailError(err, account.smtp, secrets()));
    }
    track(
      fileSentCopy(raw, id).catch((err) => log.warn(`mail: could not file a copy in Sent — ${friendlyMailError(err, account?.imap, secrets())}`)),
    );
    return { messageId: id, threadKey: parent?.threadKey ?? threadKeyFromId(id), from: formatAddr(from) };
  };

  const setRead: MailModule['api']['setRead'] = async (message, read) => {
    if (!account) return;
    const meta = getMeta(message.id);
    const inboxPath = folderFor('inbox')?.path ?? 'INBOX';
    const loc = meta?.locs.find((l) => l.path === inboxPath) ?? meta?.locs[0];
    if (!loc) return;
    const st = await folderStatus(loc.path, 5 * 60_000);
    if (st.uidValidity !== loc.uidValidity) return;
    await need().setFlag(loc.path, [loc.uid], '\\Seen', read);
  };

  const api: MailModule['api'] = {
    get enabled() {
      return !!account;
    },
    async send(to, subject, body) {
      const r = await sendMail({ to, subject, body });
      return { messageId: r.messageId };
    },
    async search(query, max = 10) {
      const found = await search(query, undefined, Math.min(Math.max(max, 1), 50));
      return found.map((h) => ({ id: h.ref, from: h.from, subject: h.subject, snippet: h.snippet, date: h.date }));
    },
    sendMail,
    setRead,
  };

  function status(): MailStatus {
    if (!account) return { configured: false, state: 'off' };
    return {
      configured: true,
      source,
      email: account.email,
      name: account.name,
      provider: account.provider,
      state,
      error: lastError,
      lastSyncAt,
      folders: { inbox: folderFor('inbox')?.path, sent: folderFor('sent')?.path, drafts: folderFor('drafts')?.path },
    };
  }

  function publicAccount(): Record<string, unknown> {
    const st = status();
    if (!account) return { configured: false, status: st };
    const strip = (l: ServerLogin) => ({ host: l.host, port: l.port, secure: l.secure, user: l.user, hasPassword: !!l.pass });
    return {
      configured: true,
      source,
      status: st,
      account: { provider: account.provider, email: account.email, name: account.name ?? null, imap: strip(account.imap), smtp: strip(account.smtp), savedAt: account.savedAt ?? null },
    };
  }

  /** Merges a PUT body with the preset and the saved account (a missing password keeps the saved one). */
  function buildAccount(b: z.output<typeof accountBody>): MailAccount {
    const preset = PROVIDERS.find((p) => p.id === b.provider) ?? PROVIDERS[PROVIDERS.length - 1];
    const prev = account && account.email.toLowerCase() === b.email.toLowerCase() ? account : undefined;
    const login = (which: 'imap' | 'smtp'): ServerLogin => {
      const given = b[which] ?? {};
      const base = preset[which];
      const host = given.host || base.host || prev?.[which].host;
      if (!host) throw new HttpError(400, `${which}.host: enter the ${which.toUpperCase()} server`);
      const pass = given.password ?? b.password ?? prev?.[which].pass;
      if (!pass) throw new HttpError(400, 'password: enter the app password');
      return {
        host,
        port: given.port ?? (given.host || base.host ? base.port : prev?.[which].port) ?? base.port,
        secure: given.secure ?? (given.host || base.host ? base.secure : prev?.[which].secure) ?? base.secure,
        user: given.user || b.email,
        pass,
      };
    };
    return { provider: b.provider, email: b.email, name: b.name || undefined, imap: login('imap'), smtp: login('smtp'), savedAt: ctx.now().toISOString() };
  }

  async function verify(a: MailAccount): Promise<void> {
    const i = backends.imap(a.imap, log);
    try {
      await i.connect();
      await i.folders();
    } catch (err) {
      throw new HttpError(400, `Incoming mail (IMAP): ${friendlyMailError(err, a.imap, [a.imap.pass, a.smtp.pass])}`);
    } finally {
      await i.close().catch(() => undefined);
    }
    const s = backends.smtp(a.smtp);
    try {
      await s.verify();
    } catch (err) {
      throw new HttpError(400, `Outgoing mail (SMTP): ${friendlyMailError(err, a.smtp, [a.imap.pass, a.smtp.pass])}`);
    } finally {
      s.close();
    }
  }

  function attIndex(ref: string, index: string): number {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i > 500) throw new HttpError(400, 'index: not an attachment number');
    if (ref.length > 1000) throw new HttpError(400, 'Invalid message reference');
    return i;
  }

  async function registerRoutes(app: FastifyInstance): Promise<void> {
    app.get('/api/mail/status', async () => status());
    app.get('/api/mail/providers', async () => PROVIDERS);

    app.get('/api/mail/account', async (req) => {
      requireOwner(req);
      return publicAccount();
    });

    app.put('/api/mail/account', async (req) => {
      requireOwner(req);
      const body = parseBody(accountBody, req.body);
      const next = buildAccount(body);
      if (body.verify !== false) await verify(next);
      const changedMailbox = !account || account.email.toLowerCase() !== next.email.toLowerCase() || account.imap.host !== next.imap.host;
      await teardown();
      writeStored(next);
      account = next;
      source = 'device';
      state = 'off';
      lastError = undefined;
      if (changedMailbox) lastSyncAt = undefined;
      log.info(`mail: account set to ${next.email} (${next.imap.host})`);
      await begin();
      return publicAccount();
    });

    app.delete('/api/mail/account', async (req) => {
      requireOwner(req);
      if (!existsSync(file)) {
        if (source === 'env') throw new HttpError(409, 'This account comes from the hub settings (ORBIT_MAIL_*). Remove it there.');
        throw new HttpError(404, 'No mail account is set up on this device');
      }
      await teardown();
      rmSync(file, { force: true });
      resolveAccount();
      state = 'off';
      lastError = undefined;
      lastSyncAt = undefined;
      await begin();
      return { ok: true, status: status() };
    });

    app.post('/api/mail/sync', async () => {
      if (!account) throw new HttpError(409, 'No mail account is set up on this hub');
      const created = await serverCall(syncNow);
      return { ok: true, created: created.length };
    });

    app.get('/api/mail/folders', async () => {
      const api = need();
      await serverCall(async () => {
        if (!folders.length) await loadFolders(api);
      });
      const out = [];
      for (const f of folders.filter((x) => x.selectable)) {
        const r = roleOf(f);
        let counts: { messages?: number; unseen?: number } = {};
        if (r === 'inbox' || r === 'sent' || r === 'drafts') {
          try {
            const st = await folderStatus(f.path);
            counts = { messages: st.messages, unseen: st.unseen };
          } catch {
            counts = {};
          }
        }
        out.push({ path: f.path, name: r === 'inbox' ? 'Inbox' : f.name, role: r ?? null, ...counts });
      }
      const rank = (r: string | null) => ['inbox', 'sent', 'drafts', 'archive', 'all', 'flagged', 'junk', 'trash'].indexOf(r ?? '') + 1 || 99;
      return out.sort((a, b) => rank(a.role) - rank(b.role) || a.path.localeCompare(b.path));
    });

    app.get('/api/mail/folders/messages', async (req) => {
      const q = parseBody(z.object({ path: z.string().min(1).max(500), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
      return serverCall(() => listFolder(q.path, q.limit));
    });

    app.get('/api/mail/search', async (req) => {
      const q = parseBody(z.object({ q: z.string().trim().min(1).max(200), path: z.string().min(1).max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }), req.query);
      return serverCall(() => search(q.q, q.path, q.limit));
    });

    app.get<{ Params: { ref: string } }>('/api/mail/messages/:ref', async (req) => fullMessage(req.params.ref));

    app.get<{ Params: { ref: string; index: string } }>('/api/mail/messages/:ref/attachments/:index', async (req, reply) => {
      const index = attIndex(req.params.ref, req.params.index);
      const { a } = await attachment(req.params.ref, index);
      return sendFile(reply, a, index);
    });

    // One-time link for clients that download with a plain HTTP tool (the tablet saves to ~/Downloads):
    // no device token ever appears in a URL.
    app.post<{ Params: { ref: string; index: string } }>('/api/mail/messages/:ref/attachments/:index/link', async (req) => {
      const index = attIndex(req.params.ref, req.params.index);
      const { a } = await attachment(req.params.ref, index);
      const now = Date.now();
      for (const [k, t] of tickets) if (t.expires < now) tickets.delete(k);
      if (tickets.size > 200) throw new HttpError(429, 'Too many downloads waiting');
      const ticket = randomBytes(24).toString('base64url');
      tickets.set(ticket, { ref: req.params.ref, index, expires: now + TICKET_TTL_MS });
      return { path: `/mail/dl/${ticket}`, filename: safeFilename(a.filename, `attachment-${index + 1}`), size: a.size, expiresAt: new Date(now + TICKET_TTL_MS).toISOString() };
    });

    app.get<{ Params: { ticket: string } }>('/mail/dl/:ticket', async (req, reply) => {
      const t = tickets.get(req.params.ticket);
      tickets.delete(req.params.ticket);
      if (!t || t.expires < Date.now()) return reply.code(404).send({ error: 'This download link has expired' });
      const { a } = await attachment(t.ref, t.index);
      return sendFile(reply, a, t.index);
    });

    app.post('/api/mail/compose', async (req, reply) => {
      const b = parseBody(composeBody, req.body);
      if (!account) throw new HttpError(409, 'Set up a mail account first');
      let to: Addr[];
      let cc: Addr[];
      try {
        to = parseRecipients(b.to);
        cc = parseRecipients(b.cc);
      } catch (err) {
        throw new HttpError(400, errorMessage(err));
      }
      if (!to.length) throw new HttpError(400, 'to: add at least one recipient');
      if (!b.body.trim() && b.mode !== 'forward') throw new HttpError(400, 'body: write a message first');
      const parent = b.inReplyTo ? store.get('inbox', b.inReplyTo) : undefined;
      if (b.inReplyTo && (!parent || parent.channel !== 'email')) throw new HttpError(400, 'inReplyTo: message not found');
      let forwardCount = 0;
      if (b.forwardOf) {
        const { loc } = locFor(b.forwardOf);
        if (loc) forwardCount = (await serverCall(() => loadParsed(loc)).then((p) => shownAttachments(p.attachments ?? []).length)) ?? 0;
      }
      const subject = b.subject.trim() || '(no subject)';
      const names = to.map((a) => a.name || a.address);
      const vendor = findVendorByEmail(store, to[0].address);
      const eventId = parent?.eventId ?? (vendor ? soleUpcomingEventFor(store, vendor.id, ctx.now()) : undefined);
      const lines = [
        `Send an email from ${account.email} to ${to.map(formatAddr).join(', ')}`,
        ...(cc.length ? [`Cc: ${cc.map(formatAddr).join(', ')}`] : []),
        `Subject: ${subject}`,
        ...(forwardCount ? [`With ${forwardCount} attachment${forwardCount === 1 ? '' : 's'} from the original`] : []),
        '',
        b.body,
      ];
      const verb = b.mode === 'forward' ? 'Forward' : b.mode === 'new' ? 'Email' : 'Reply';
      const approval = ctx.approvals.request({
        kind: 'send_email',
        title: `${verb} to ${truncate(names[0], 40)}${names.length > 1 ? ` +${names.length - 1}` : ''}: ${truncate(subject, 60)}`,
        summary: lines.join('\n'),
        payload: {
          to: to.map(formatAddr).join(', '),
          cc: cc.length ? cc.map(formatAddr).join(', ') : undefined,
          subject,
          body: b.body,
          inReplyTo: parent?.id,
          forwardOf: b.forwardOf,
          threadKey: parent?.threadKey,
          vendorId: parent?.vendorId ?? vendor?.id,
          eventId,
          mode: b.mode,
        },
        editableText: b.body,
        eventId,
        requestedBy: 'user',
      });
      if (parent) store.patch('inbox', parent.id, { draftApprovalId: approval.id });
      return reply.code(202).send(approval);
    });
  }

  return {
    api,
    configured: () => !!account,
    status,
    secrets,
    async start() {
      if (running) return;
      running = true;
      await begin();
    },
    async stop() {
      running = false;
      await teardown();
      state = 'off';
    },
    syncNow,
    registerRoutes,
    async idle() {
      await Promise.allSettled([...background]);
      await chain;
    },
  };
}
