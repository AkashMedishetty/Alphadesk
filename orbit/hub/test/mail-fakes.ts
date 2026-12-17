/**
 * In-memory IMAP + SMTP server implementing the mail integration's backend interface
 * (src/integrations/mail-backend.ts). Messages are real RFC 822 sources built with nodemailer's
 * MailComposer, so parsing, threading and sanitising run on genuine MIME.
 */
import MailComposer from 'nodemailer/lib/mail-composer';
import type { Logger } from '../src/context.ts';
import type { FetchedMessage, FolderInfo, ImapApi, ImapEvent, MailBackends, SearchQuery, ServerLogin, SmtpApi } from '../src/integrations/mail-backend.ts';

interface StoredMsg {
  uid: number;
  flags: Set<string>;
  raw: Buffer;
  internalDate: Date;
}

interface Folder {
  info: FolderInfo;
  uidValidity: string;
  uidNext: number;
  msgs: StoredMsg[];
}

export interface FakeMailOptions {
  password?: string;
  /** Folder paths and their special use. INBOX is always there. */
  folders?: Array<[string, string | undefined]>;
}

export class FakeMailServer {
  readonly password: string;
  readonly folders = new Map<string, Folder>();
  readonly smtpSent: Array<{ raw: Buffer; from: string; to: string[] }> = [];
  readonly logins: string[] = [];
  readonly watchers = new Set<{ path: string; cb: (ev: ImapEvent) => void }>();
  /** When set, the next IMAP or SMTP login fails with this error. */
  failNext?: Error;
  /** When set, the next SMTP send fails with this error. */
  failSmtpNext?: Error;
  now = () => new Date();

  constructor(opts: FakeMailOptions = {}) {
    this.password = opts.password ?? 'fake app password';
    this.addFolder('INBOX', '\\Inbox');
    for (const [path, use] of opts.folders ?? [
      ['Sent', '\\Sent'],
      ['Drafts', '\\Drafts'],
      ['Trash', '\\Trash'],
    ]) {
      this.addFolder(path, use);
    }
  }

  addFolder(path: string, specialUse?: string): void {
    this.folders.set(path, { info: { path, name: path.split('/').pop()!, specialUse, selectable: true }, uidValidity: '1', uidNext: 1, msgs: [] });
  }

  folder(path: string): Folder {
    const f = this.folders.get(path);
    if (!f) throw new Error(`NONEXISTENT ${path}`);
    return f;
  }

  /** Puts a message into a folder; INBOX deliveries notify IDLE watchers. Returns the UID. */
  deliver(path: string, raw: Buffer, flags: string[] = [], internalDate = this.now()): number {
    const f = this.folder(path);
    const uid = f.uidNext++;
    f.msgs.push({ uid, flags: new Set(flags), raw, internalDate });
    for (const w of this.watchers) if (w.path === path) w.cb({ type: 'exists' });
    return uid;
  }

  setFlags(path: string, uid: number, flags: string[]): void {
    const m = this.folder(path).msgs.find((x) => x.uid === uid);
    if (!m) throw new Error('no such message');
    m.flags = new Set(flags);
    for (const w of this.watchers) if (w.path === path) w.cb({ type: 'flags', uid, flags });
  }

  /** Simulates the server renumbering a folder (UIDVALIDITY change). */
  renumber(path: string): void {
    const f = this.folder(path);
    f.uidValidity = String(Number(f.uidValidity) + 1);
    let uid = 1;
    for (const m of f.msgs) m.uid = uid++;
    f.uidNext = uid;
  }

  private checkLogin(login: ServerLogin): void {
    this.logins.push(login.host);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = undefined;
      throw e;
    }
    if (login.pass !== this.password) {
      const err = new Error('Command failed') as Error & { authenticationFailed: boolean; responseText: string };
      err.authenticationFailed = true;
      err.responseText = 'AUTHENTICATIONFAILED Invalid credentials (Failure)';
      throw err;
    }
  }

  backends(): MailBackends {
    const server = this;
    return {
      imap(login: ServerLogin, _log: Logger): ImapApi {
        let connected = false;
        const ensure = () => {
          if (!connected) {
            server.checkLogin(login);
            connected = true;
          }
        };
        const pick = (f: Folder, which: { uids?: number[]; fromUid?: number }): StoredMsg[] => {
          if (which.uids) return f.msgs.filter((m) => which.uids!.includes(m.uid));
          if (which.fromUid !== undefined) {
            const hit = f.msgs.filter((m) => m.uid >= which.fromUid!);
            // IMAP "N:*" always includes the newest message, even when its UID is below N.
            return hit.length ? hit : f.msgs.slice(-1);
          }
          return [];
        };
        return {
          async connect() {
            ensure();
          },
          async close() {
            connected = false;
          },
          async folders() {
            ensure();
            return [...server.folders.values()].map((f) => ({ ...f.info }));
          },
          async status(path) {
            ensure();
            const f = server.folder(path);
            return { uidValidity: f.uidValidity, uidNext: f.uidNext, messages: f.msgs.length, unseen: f.msgs.filter((m) => !m.flags.has('\\Seen')).length };
          },
          async search(path, q: SearchQuery) {
            ensure();
            return server
              .folder(path)
              .msgs.filter((m) => !q.since || m.internalDate.getTime() >= q.since.getTime())
              .filter((m) => q.seen === undefined || m.flags.has('\\Seen') === q.seen)
              .filter((m) => !q.text || m.raw.toString('utf8').toLowerCase().includes(q.text.toLowerCase()))
              .map((m) => m.uid)
              .sort((a, b) => a - b);
          },
          async fetch(path, which, opts = {}) {
            ensure();
            return pick(server.folder(path), which).map(
              (m): FetchedMessage => ({
                uid: m.uid,
                flags: [...m.flags],
                size: m.raw.length,
                internalDate: m.internalDate,
                source: opts.maxBytes ? m.raw.subarray(0, opts.maxBytes) : m.raw,
                truncated: !!opts.maxBytes && m.raw.length > opts.maxBytes,
              }),
            );
          },
          async flags(path, uids) {
            ensure();
            return server
              .folder(path)
              .msgs.filter((m) => uids.includes(m.uid))
              .map((m) => ({ uid: m.uid, flags: [...m.flags] }));
          },
          async setFlag(path, uids, flag, on) {
            ensure();
            for (const m of server.folder(path).msgs) {
              if (!uids.includes(m.uid)) continue;
              if (on) m.flags.add(flag);
              else m.flags.delete(flag);
            }
          },
          async append(path, raw, flags) {
            ensure();
            server.deliver(path, raw, flags);
          },
          watch(path, onEvent) {
            const w = { path, cb: onEvent };
            server.watchers.add(w);
            return () => server.watchers.delete(w);
          },
        };
      },
      smtp(login: ServerLogin): SmtpApi {
        return {
          async verify() {
            server.checkLogin(login);
          },
          async send(m) {
            if (server.failSmtpNext) {
              const e = server.failSmtpNext;
              server.failSmtpNext = undefined;
              throw e;
            }
            server.checkLogin(login);
            server.smtpSent.push({ raw: m.raw, from: m.from, to: m.to });
          },
          close() {},
        };
      },
    };
  }
}

export interface RawMail {
  from: string;
  to: string;
  cc?: string;
  subject: string;
  text?: string;
  html?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  date?: Date;
  attachments?: Array<{ filename: string; content: string | Buffer; contentType?: string; cid?: string; contentDisposition?: 'inline' | 'attachment' }>;
}

export async function buildRaw(m: RawMail): Promise<Buffer> {
  return new MailComposer({
    from: m.from,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    text: m.text,
    html: m.html,
    messageId: m.messageId ? `<${m.messageId}>` : undefined,
    inReplyTo: m.inReplyTo ? `<${m.inReplyTo}>` : undefined,
    references: m.references?.map((r) => `<${r}>`),
    date: m.date ?? new Date(),
    attachments: m.attachments,
  })
    .compile()
    .build();
}
