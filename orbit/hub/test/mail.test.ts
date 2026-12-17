import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { simpleParser } from 'mailparser';
import { afterEach, describe, expect, it } from 'vitest';
import type { Approval, ID, InboxMessage } from '../../shared/protocol.ts';
import { registerExecutors } from '../src/ai/executors.ts';
import type { HubContext, Orchestrator } from '../src/context.ts';
import { createHub, type Hub } from '../src/core/app.ts';
import { mailFromEnv } from '../src/core/config.ts';
import { createIntegrationsWith, type IntegrationsHandle } from '../src/integrations/index.ts';
import { ACCOUNT_FILE, friendlyMailError } from '../src/integrations/mail.ts';
import { normMessageId, normSubject, parseIdList, parseRecipients, replySubject, richToPlain, sanitizeHtml } from '../src/integrations/mail-content.ts';
import { createLogger } from '../src/util/log.ts';
import { FakeMailServer, buildRaw } from './mail-fakes.ts';
import { addUserDevice, bootstrapOwner, tempDir, testConfig } from './helpers.ts';

const PASSWORD = 'abcd efgh ijkl mnop'; // fake app password
const ME = 'akash@phe.example';

// ───────────────────────────── harness ─────────────────────────────

interface MailHub {
  hub: Hub;
  integ: IntegrationsHandle;
  server: FakeMailServer;
  triaged: ID[];
  logs: string[];
  dir: string;
  owner: Record<string, string>;
  close(): Promise<void>;
}

const open: MailHub[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function mailHub(opts: { env?: boolean } = {}): Promise<MailHub> {
  const dir = tempDir();
  const server = new FakeMailServer({ password: PASSWORD });
  const triaged: ID[] = [];
  const logs: string[] = [];
  let integ!: IntegrationsHandle;
  const config = testConfig(dir, opts.env ? { mail: mailFromEnv(envVars())! } : {});
  const hub = await createHub({
    config,
    log: createLogger('info', (l) => logs.push(l)),
    clientDist: join(dir, 'no-client'),
    createIntegrations: (ctx) => {
      integ = createIntegrationsWith(ctx, { mail: { backends: server.backends(), pollMs: 3_600_000, pushDebounceMs: 5, sentCheckDelayMs: 0 } });
      return integ;
    },
    createOrchestrator: (ctx: HubContext) => {
      const orch: Orchestrator = {
        run() {},
        cancel() {},
        sessions: { start: async () => 'S1', send: async () => {}, stop: async () => {} },
        async triage(id) {
          triaged.push(id);
        },
      };
      registerExecutors(ctx, () => orch); // the real send_email executor
      return orch;
    },
  });
  await hub.start({ port: 0, host: '127.0.0.1', scheduler: false });
  const { headers } = await bootstrapOwner(hub);
  const h: MailHub = {
    hub,
    integ,
    server,
    triaged,
    logs,
    dir,
    owner: headers,
    async close() {
      await hub.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  open.push(h);
  return h;
}

function envVars(): NodeJS.ProcessEnv {
  return {
    ORBIT_MAIL_IMAP_HOST: 'imap.example.net',
    ORBIT_MAIL_IMAP_USER: ME,
    ORBIT_MAIL_IMAP_PASS: PASSWORD,
    ORBIT_MAIL_FROM: `Akash <${ME}>`,
  };
}

async function setupAccount(h: MailHub, extra: Record<string, unknown> = {}) {
  return h.hub.app.inject({
    method: 'PUT',
    url: '/api/mail/account',
    headers: h.owner,
    payload: { provider: 'gmail', email: ME, name: 'Akash', password: PASSWORD, ...extra },
  });
}

const tick = () => new Promise((r) => setTimeout(r, 20));

async function waitFor<T>(fn: () => T | undefined | false, ms = 2000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('timed out waiting');
    await tick();
  }
}

function emails(h: MailHub): InboxMessage[] {
  return h.hub.store.list('inbox', { channel: 'email' }).sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

/** A thread: Rose writes, we reply (Sent), Rose replies again; plus an unrelated newsletter. */
async function seedMailbox(s: FakeMailServer) {
  const first = await buildRaw({
    from: 'Rose Florist <rose@rosepetal.example>',
    to: ME,
    subject: 'Mandap florals',
    text: 'Can we confirm 500 marigold strings for Friday?',
    messageId: 'm1@rosepetal.example',
    date: minutesAgo(90),
  });
  const ours = await buildRaw({
    from: `Akash <${ME}>`,
    to: 'rose@rosepetal.example',
    subject: 'Re: Mandap florals',
    text: 'Yes, confirmed.',
    messageId: 'm2@phe.example',
    inReplyTo: 'm1@rosepetal.example',
    references: ['m1@rosepetal.example'],
    date: minutesAgo(80),
  });
  const reply = await buildRaw({
    from: 'Rose Florist <rose@rosepetal.example>',
    to: ME,
    cc: 'Neha <neha@phe.example>',
    subject: 'Re: Mandap florals',
    html: '<p>Great, <b>thanks</b>!</p><script>alert(1)</script><img src="https://track.example/p.gif"><a href="javascript:alert(1)">x</a><a href="https://rosepetal.example/quote">quote</a>',
    messageId: 'm3@rosepetal.example',
    inReplyTo: 'm2@phe.example',
    references: ['m1@rosepetal.example', 'm2@phe.example'],
    date: minutesAgo(30),
    attachments: [{ filename: 'quote.pdf', content: Buffer.from('%PDF-1.4 fake quote'), contentType: 'application/pdf' }],
  });
  const news = await buildRaw({ from: 'news@venues.example', to: ME, subject: 'Venue digest', text: 'This week in venues.', messageId: 'n1@venues.example', date: minutesAgo(20) });
  s.deliver('INBOX', first, ['\\Seen'], minutesAgo(90));
  s.deliver('Sent', ours, ['\\Seen'], minutesAgo(80));
  s.deliver('INBOX', reply, [], minutesAgo(30));
  s.deliver('INBOX', news, [], minutesAgo(20));
}

// ───────────────────────────── pure helpers ─────────────────────────────

describe('mail helpers', () => {
  it('reads ORBIT_MAIL_* with sensible defaults', () => {
    expect(mailFromEnv({})).toBeUndefined();
    const m = mailFromEnv({ ...envVars(), ORBIT_MAIL_SMTP_PORT: '587' })!;
    expect(m.imap).toEqual({ host: 'imap.example.net', port: 993, secure: true, user: ME, pass: PASSWORD });
    expect(m.smtp).toEqual({ host: 'smtp.example.net', port: 587, secure: false, user: ME, pass: PASSWORD });
    expect(m.from).toBe(`Akash <${ME}>`);
    expect(mailFromEnv({ ...envVars(), ORBIT_MAIL_IMAP_TLS: '0' })!.imap.port).toBe(143);
  });

  it('rebuilds HTML into a safe rich-text subset', () => {
    const out = sanitizeHtml(
      '<html><head><style>p{color:red}</style><title>t</title></head><body onload="x()">' +
        '<p class="a" style="x">Hi &amp; <b onclick="evil()">bold</b> &lt;tag&gt;</p>' +
        '<script>alert(1)</script><img src="https://t.example/pixel.gif" onerror="x">' +
        '<a href="javascript:alert(1)">bad</a> <a href="https://ok.example/?a=1&amp;b=&quot;2&quot;">good</a>' +
        '<iframe src="https://evil.example"></iframe><h2>Head</h2><ul><li>one<li>two</ul><table><tr><td>a</td><td>b</td></tr></table></body></html>',
    );
    expect(out).not.toMatch(/script|style|onclick|onerror|onload|img|iframe|javascript|class=|color:red|pixel/i);
    expect(out).toContain('Hi &amp; <b>bold</b> &lt;tag&gt;');
    expect(out).toContain('<a href="https://ok.example/?a=1&amp;b=&quot;2&quot;">good</a>');
    expect(out).toContain('bad'); // the text of a dropped link stays
    expect(out).toContain('<b>Head</b>');
    expect(out).toMatch(/<ul><li>one<li>two<\/li><\/li><\/ul>|<ul><li>one<\/li><li>two<\/li><\/ul>|<ul><li>one<li>two/);
    expect(sanitizeHtml('<img src="x"><style>a{}</style>')).toBe('');
    // Unclosed tags are closed; stray closers are ignored.
    expect(sanitizeHtml('<b><i>x')).toBe('<b><i>x</i></b>');
    expect(sanitizeHtml('</b>y')).toBe('y');
    expect(richToPlain(sanitizeHtml('<p>Hi &amp; bye</p><p>Two</p><ul><li>a</li><li>b</li></ul>'))).toBe('Hi & bye\n\nTwo\n\n• a\n• b');
  });

  it('normalises ids, subjects and recipients', () => {
    expect(normMessageId(' <abc@x.y> ')).toBe('abc@x.y');
    expect(parseIdList(['<a@x> <b@x>', '<a@x>'])).toEqual(['a@x', 'b@x']);
    expect(normSubject('Re: Fwd: [PhE] RE:  Mandap   florals')).toBe('mandap florals');
    expect(replySubject('Re: x', 'reply')).toBe('Re: x');
    expect(replySubject('x', 'forward')).toBe('Fwd: x');
    expect(parseRecipients('Rose <rose@x.co>, b@y.org; "Doe, J" <j@z.in>')).toEqual([
      { name: 'Rose', address: 'rose@x.co' },
      { name: undefined, address: 'b@y.org' },
      { name: 'Doe, J', address: 'j@z.in' },
    ]);
    expect(() => parseRecipients('rose')).toThrow(/not an email address/);
    expect(() => parseRecipients('a@b.co\r\nBcc: x@y.z')).toThrow(/one line/);
  });

  it('explains failures without secrets', () => {
    expect(friendlyMailError(Object.assign(new Error('x'), { authenticationFailed: true }))).toMatch(/did not accept the sign-in/);
    expect(friendlyMailError(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), { host: 'imap.nope', port: 993 })).toMatch(/Cannot find the server imap\.nope/);
    expect(friendlyMailError(new Error(`weird ${PASSWORD}`), undefined, [PASSWORD])).not.toContain(PASSWORD);
  });
});

// ───────────────────────────── account ─────────────────────────────

describe('mail account', () => {
  it('owner sets it up on a device: verified, stored 0600, never echoed', async () => {
    const h = await mailHub();
    const st0 = await h.hub.app.inject({ method: 'GET', url: '/api/mail/status', headers: h.owner });
    expect(st0.json()).toMatchObject({ configured: false, state: 'off' });

    const bad = await setupAccount(h, { password: 'wrong password' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Incoming mail \(IMAP\): The mail server did not accept the sign-in/);
    expect(existsSync(join(h.dir, ACCOUNT_FILE))).toBe(false);

    const ok = await setupAccount(h);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).not.toContain(PASSWORD);
    expect(ok.json()).toMatchObject({
      configured: true,
      source: 'device',
      account: { provider: 'gmail', email: ME, imap: { host: 'imap.gmail.com', port: 993, secure: true, user: ME, hasPassword: true }, smtp: { host: 'smtp.gmail.com', port: 465 } },
    });
    const file = join(h.dir, ACCOUNT_FILE);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8')).imap.pass).toBe(PASSWORD);

    const got = await h.hub.app.inject({ method: 'GET', url: '/api/mail/account', headers: h.owner });
    expect(got.body).not.toContain(PASSWORD);

    // Editing without a password keeps the saved one.
    const edit = await setupAccount(h, { password: undefined, name: 'Akash S' });
    expect(edit.statusCode).toBe(200);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ name: 'Akash S', imap: { pass: PASSWORD } });

    expect(h.logs.join('\n')).not.toContain(PASSWORD);
    expect(h.hub.ctx.integrations.email?.enabled).toBe(true);

    const del = await h.hub.app.inject({ method: 'DELETE', url: '/api/mail/account', headers: h.owner });
    expect(del.statusCode).toBe(200);
    expect(existsSync(file)).toBe(false);
    expect(h.hub.ctx.integrations.email?.enabled).toBe(false);
  });

  it('only an owner can see or change the account', async () => {
    const h = await mailHub();
    const member = await addUserDevice(h.hub, h.owner, 'member');
    const viewer = await addUserDevice(h.hub, h.owner, 'viewer');
    expect((await h.hub.app.inject({ method: 'GET', url: '/api/mail/account', headers: member.headers })).statusCode).toBe(403);
    expect((await h.hub.app.inject({ method: 'PUT', url: '/api/mail/account', headers: member.headers, payload: { email: ME, password: PASSWORD } })).statusCode).toBe(403);
    expect((await h.hub.app.inject({ method: 'PUT', url: '/api/mail/account', headers: viewer.headers, payload: { email: ME, password: PASSWORD } })).statusCode).toBe(403);
    expect((await h.hub.app.inject({ method: 'GET', url: '/api/mail/status', headers: member.headers })).statusCode).toBe(200);
    expect((await h.hub.app.inject({ method: 'GET', url: '/api/mail/status' })).statusCode).toBe(401);
  });

  it('validates hosts and needs a password for a new account', async () => {
    const h = await mailHub();
    const r1 = await h.hub.app.inject({ method: 'PUT', url: '/api/mail/account', headers: h.owner, payload: { provider: 'other', email: ME, password: 'x' } });
    expect(r1.statusCode).toBe(400);
    expect(r1.json().error).toMatch(/imap\.host/);
    const r2 = await h.hub.app.inject({ method: 'PUT', url: '/api/mail/account', headers: h.owner, payload: { provider: 'gmail', email: ME } });
    expect(r2.json().error).toMatch(/app password/);
    const r3 = await h.hub.app.inject({
      method: 'PUT',
      url: '/api/mail/account',
      headers: h.owner,
      payload: { provider: 'other', email: ME, password: 'x', imap: { host: 'mail.x.com; rm -rf', port: 993, secure: true } },
    });
    expect(r3.statusCode).toBe(400);
  });

  it('uses ORBIT_MAIL_* from env until a device account replaces it', async () => {
    const h = await mailHub({ env: true });
    const st = (await h.hub.app.inject({ method: 'GET', url: '/api/mail/status', headers: h.owner })).json();
    expect(st).toMatchObject({ configured: true, source: 'env', email: ME });
    const del = await h.hub.app.inject({ method: 'DELETE', url: '/api/mail/account', headers: h.owner });
    expect(del.statusCode).toBe(409);
  });
});

// ───────────────────────────── sync ─────────────────────────────

describe('mail sync', () => {
  it('syncs INBOX and Sent into threaded email messages, deduped, and triages new unread mail', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    expect((await setupAccount(h)).statusCode).toBe(200);
    await h.integ.mail.syncNow();

    const all = emails(h);
    expect(all.map((m) => [m.direction, m.subject, m.read])).toEqual([
      ['in', 'Mandap florals', true],
      ['out', 'Re: Mandap florals', true],
      ['in', 'Re: Mandap florals', false],
      ['in', 'Venue digest', false],
    ]);
    const [first, ours, reply, news] = all;
    expect(first.threadKey).toBe('mail:m1@rosepetal.example');
    expect(ours.threadKey).toBe(first.threadKey);
    expect(reply.threadKey).toBe(first.threadKey);
    expect(news.threadKey).toBe('mail:n1@venues.example');
    expect(reply).toMatchObject({ externalId: 'm3@rosepetal.example', from: 'Rose Florist <rose@rosepetal.example>', cc: 'Neha <neha@phe.example>', attachments: 1 });
    expect(reply.body).toBe('Great, thanks!\n\nxquote'); // HTML-only mail with an attachment: text derived from the safe rich text
    expect(reply.body).not.toMatch(/alert|script/);
    // Only new unread inbound mail is triaged (not the read one, not our own).
    expect(h.triaged.sort()).toEqual([reply.id, news.id].sort());

    // Idempotent.
    await h.integ.mail.syncNow();
    expect(emails(h)).toHaveLength(4);
    expect(h.triaged).toHaveLength(2);

    // UIDVALIDITY changed: resync without duplicates.
    h.server.renumber('INBOX');
    await h.integ.mail.syncNow();
    expect(emails(h)).toHaveLength(4);
  });

  it('IDLE push brings in new mail; read state mirrors both ways', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    await setupAccount(h);
    await h.integ.mail.syncNow();

    h.server.deliver('INBOX', await buildRaw({ from: 'dj@kabir.example', to: ME, subject: 'Sound check', text: 'Can we do 6 pm?', messageId: 'd1@kabir.example' }));
    const dj = await waitFor(() => emails(h).find((m) => m.externalId === 'd1@kabir.example'));
    expect(dj.read).toBe(false);
    await waitFor(() => h.triaged.includes(dj.id));

    // Orbit → server
    const patched = await h.hub.app.inject({ method: 'PATCH', url: `/api/inbox/${dj.id}`, headers: h.owner, payload: { read: true } });
    expect(patched.statusCode).toBe(200);
    const inbox = h.server.folder('INBOX');
    await waitFor(() => inbox.msgs.find((m) => m.raw.toString().includes('d1@kabir.example'))!.flags.has('\\Seen'));

    // Server → Orbit (another mail client marked it unread)
    const uid = inbox.msgs.find((m) => m.raw.toString().includes('d1@kabir.example'))!.uid;
    h.server.setFlags('INBOX', uid, []);
    await waitFor(() => h.hub.store.get('inbox', dj.id)!.read === false);
  });

  it('threads "Re:" mail without reference headers by subject and participants', async () => {
    const h = await mailHub();
    await setupAccount(h);
    h.server.deliver('INBOX', await buildRaw({ from: 'priya@client.example', to: ME, subject: 'Reception enquiry', text: 'Hello', messageId: 'p1@client.example', date: minutesAgo(50) }), [], minutesAgo(50));
    h.server.deliver('INBOX', await buildRaw({ from: 'priya@client.example', to: ME, subject: 'RE: Reception enquiry', text: 'Any update?', messageId: 'p2@client.example', date: minutesAgo(10) }), [], minutesAgo(10));
    h.server.deliver('INBOX', await buildRaw({ from: 'someone@else.example', to: ME, subject: 'Re: Reception enquiry', text: 'Different person', messageId: 'p3@else.example', date: minutesAgo(5) }), [], minutesAgo(5));
    await h.integ.mail.syncNow();
    const [a, b, c] = emails(h);
    expect(b.threadKey).toBe(a.threadKey);
    expect(c.threadKey).not.toBe(a.threadKey);
  });
});

// ───────────────────────────── reading ─────────────────────────────

describe('reading mail', () => {
  it('returns a sanitised full message, lists attachments and serves them', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    await setupAccount(h);
    await h.integ.mail.syncNow();
    const reply = emails(h).find((m) => m.externalId === 'm3@rosepetal.example')!;

    const res = await h.hub.app.inject({ method: 'GET', url: `/api/mail/messages/${reply.id}`, headers: h.owner });
    expect(res.statusCode).toBe(200);
    const msg = res.json();
    expect(msg).toMatchObject({ id: reply.id, folder: 'INBOX', subject: 'Re: Mandap florals', from: { name: 'Rose Florist', address: 'rose@rosepetal.example' }, cc: [{ name: 'Neha', address: 'neha@phe.example' }] });
    expect(msg.html).toContain('<b>thanks</b>');
    expect(msg.html).toContain('<a href="https://rosepetal.example/quote">quote</a>');
    expect(msg.html).not.toMatch(/script|img|javascript|track\.example/);
    expect(msg.attachments).toEqual([{ index: 0, filename: 'quote.pdf', contentType: 'application/pdf', size: 19, inline: false }]);

    const file = await h.hub.app.inject({ method: 'GET', url: `/api/mail/messages/${reply.id}/attachments/0`, headers: h.owner });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toContain('attachment; filename="quote.pdf"');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.body).toBe('%PDF-1.4 fake quote');
    expect((await h.hub.app.inject({ method: 'GET', url: `/api/mail/messages/${reply.id}/attachments/0` })).statusCode).toBe(401);
    expect((await h.hub.app.inject({ method: 'GET', url: `/api/mail/messages/${reply.id}/attachments/7`, headers: h.owner })).statusCode).toBe(404);

    // One-time download link (no token in the URL), single use.
    const link = (await h.hub.app.inject({ method: 'POST', url: `/api/mail/messages/${reply.id}/attachments/0/link`, headers: h.owner })).json();
    expect(link.path).toMatch(/^\/mail\/dl\/[A-Za-z0-9_-]{30,}$/);
    const dl = await h.hub.app.inject({ method: 'GET', url: link.path });
    expect(dl.statusCode).toBe(200);
    expect(dl.body).toBe('%PDF-1.4 fake quote');
    expect((await h.hub.app.inject({ method: 'GET', url: link.path })).statusCode).toBe(404);
    expect((await h.hub.app.inject({ method: 'GET', url: '/mail/dl/not-a-ticket' })).statusCode).toBe(404);
  });

  it('lists folders, reads any folder on demand and searches', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    h.server.deliver('Drafts', await buildRaw({ from: ME, to: 'venue@hall.example', subject: 'Hold the date', text: 'Draft text', messageId: 'dr1@phe.example' }), ['\\Draft']);
    await setupAccount(h);
    await h.integ.mail.syncNow();

    const folders = (await h.hub.app.inject({ method: 'GET', url: '/api/mail/folders', headers: h.owner })).json();
    expect(folders.map((f: { name: string; role: string }) => [f.name, f.role])).toEqual([
      ['Inbox', 'inbox'],
      ['Sent', 'sent'],
      ['Drafts', 'drafts'],
      ['Trash', 'trash'],
    ]);
    expect(folders[0]).toMatchObject({ messages: 3, unseen: 2 });

    const drafts = (await h.hub.app.inject({ method: 'GET', url: '/api/mail/folders/messages?path=Drafts', headers: h.owner })).json();
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ subject: 'Hold the date', to: 'venue@hall.example', snippet: 'Draft text', folder: 'Drafts' });
    expect(drafts[0].ref).toMatch(/^f_/);
    const draft = (await h.hub.app.inject({ method: 'GET', url: `/api/mail/messages/${drafts[0].ref}`, headers: h.owner })).json();
    expect(draft).toMatchObject({ subject: 'Hold the date', text: 'Draft text', folder: 'Drafts', id: null });
    expect((await h.hub.app.inject({ method: 'GET', url: '/api/mail/messages/f_garbage', headers: h.owner })).statusCode).toBe(404);

    const found = (await h.hub.app.inject({ method: 'GET', url: '/api/mail/search?q=marigold', headers: h.owner })).json();
    expect(found.map((x: { subject: string }) => x.subject)).toEqual(['Mandap florals']);
    expect(found[0].id).toBeTruthy(); // synced messages resolve to their inbox id
  });
});

// ───────────────────────────── sending ─────────────────────────────

describe('sending mail', () => {
  it('compose creates a send_email approval; only approving sends it, threaded, and the Sent copy is not duplicated', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    // A cPanel-style host: the hub files the Sent copy itself (Gmail / Microsoft 365 / Zoho do it on their own).
    await setupAccount(h, { provider: 'other', imap: { host: 'mail.phe.example', port: 993, secure: true }, smtp: { host: 'mail.phe.example', port: 465, secure: true } });
    await h.integ.mail.syncNow();
    const reply = emails(h).find((m) => m.externalId === 'm3@rosepetal.example')!;

    const res = await h.hub.app.inject({
      method: 'POST',
      url: '/api/mail/compose',
      headers: h.owner,
      payload: { mode: 'replyAll', to: 'Rose Florist <rose@rosepetal.example>', cc: 'neha@phe.example', subject: 'Re: Mandap florals', body: 'Thank you, see you Friday.', inReplyTo: reply.id },
    });
    expect(res.statusCode).toBe(202);
    const approval = res.json() as Approval;
    expect(approval).toMatchObject({ kind: 'send_email', state: 'pending', requestedBy: 'user', editableText: 'Thank you, see you Friday.' });
    expect(approval.payload).toMatchObject({ to: 'Rose Florist <rose@rosepetal.example>', cc: 'neha@phe.example', inReplyTo: reply.id, threadKey: reply.threadKey });
    expect(approval.summary).toContain(`from ${ME}`);
    expect(h.hub.store.get('inbox', reply.id)!.draftApprovalId).toBe(approval.id);
    expect(h.server.smtpSent).toHaveLength(0); // nothing left the hub

    const decided = await h.hub.app.inject({
      method: 'POST',
      url: `/api/approvals/${approval.id}/decide`,
      headers: h.owner,
      payload: { decision: 'approve', editedText: 'Thank you — see you on Friday.' },
    });
    expect(decided.json()).toMatchObject({ state: 'executed' });
    expect(h.server.smtpSent).toHaveLength(1);
    const sent = h.server.smtpSent[0];
    expect(sent.from).toBe(ME);
    expect(sent.to.sort()).toEqual(['neha@phe.example', 'rose@rosepetal.example']);
    const parsed = await simpleParser(sent.raw);
    expect(parsed.text?.trim()).toBe('Thank you — see you on Friday.');
    expect(parsed.inReplyTo).toBe('<m3@rosepetal.example>');
    expect(parsed.references).toEqual(['<m1@rosepetal.example>', '<m2@phe.example>', '<m3@rosepetal.example>']);
    expect(parsed.from?.value[0]).toMatchObject({ name: 'Akash', address: ME });

    const out = emails(h).filter((m) => m.direction === 'out').pop()!;
    expect(out).toMatchObject({ threadKey: reply.threadKey, externalId: normMessageId(parsed.messageId), cc: 'neha@phe.example', from: `Akash <${ME}>` });

    // The hub files a copy in Sent (the fake server does not) and the next sync recognises it.
    await h.integ.mail.idle();
    expect(h.server.folder('Sent').msgs).toHaveLength(2);
    await h.integ.mail.syncNow();
    expect(emails(h).filter((m) => m.externalId === out.externalId)).toHaveLength(1);
  });

  it('forwards carry the original attachments; bad input is refused; viewers cannot compose', async () => {
    const h = await mailHub();
    await seedMailbox(h.server);
    await setupAccount(h);
    await h.integ.mail.syncNow();
    const reply = emails(h).find((m) => m.externalId === 'm3@rosepetal.example')!;
    const member = await addUserDevice(h.hub, h.owner, 'member');
    const viewer = await addUserDevice(h.hub, h.owner, 'viewer');

    const fwd = await h.hub.app.inject({
      method: 'POST',
      url: '/api/mail/compose',
      headers: member.headers,
      payload: { mode: 'forward', to: 'ops@phe.example', subject: 'Fwd: Mandap florals', body: 'FYI', forwardOf: reply.id },
    });
    expect(fwd.statusCode).toBe(202);
    expect(fwd.json().summary).toContain('With 1 attachment from the original');
    const ok = await h.hub.app.inject({ method: 'POST', url: `/api/approvals/${fwd.json().id}/decide`, headers: h.owner, payload: { decision: 'approve' } });
    expect(ok.json().state).toBe('executed');
    await h.integ.mail.idle();
    expect(h.server.folder('Sent').msgs).toHaveLength(1); // Gmail files its own copy: the hub adds none
    const parsed = await simpleParser(h.server.smtpSent[0].raw);
    expect(parsed.attachments.map((a) => [a.filename, a.content.toString()])).toEqual([['quote.pdf', '%PDF-1.4 fake quote']]);

    const bad = await h.hub.app.inject({ method: 'POST', url: '/api/mail/compose', headers: h.owner, payload: { to: 'not an address', subject: 's', body: 'b' } });
    expect(bad.statusCode).toBe(400);
    const inject = await h.hub.app.inject({ method: 'POST', url: '/api/mail/compose', headers: h.owner, payload: { to: 'a@b.co\nBcc: evil@x.y', subject: 's', body: 'b' } });
    expect(inject.statusCode).toBe(400);
    const empty = await h.hub.app.inject({ method: 'POST', url: '/api/mail/compose', headers: h.owner, payload: { to: 'a@b.co', subject: 's', body: '  ' } });
    expect(empty.statusCode).toBe(400);
    expect((await h.hub.app.inject({ method: 'POST', url: '/api/mail/compose', headers: viewer.headers, payload: { to: 'a@b.co', subject: 's', body: 'b' } })).statusCode).toBe(403);
    // There is no direct-send endpoint: email always goes through an approval (SPEC hard rule 1).
    expect((await h.hub.app.inject({ method: 'POST', url: '/api/mail/send', headers: h.owner, payload: { to: 'a@b.co', subject: 's', body: 'b' } })).statusCode).toBe(404);
  });

  it('a refused SMTP login fails the approval with a calm, secret-free reason', async () => {
    const h = await mailHub();
    await setupAccount(h);
    const res = await h.hub.app.inject({ method: 'POST', url: '/api/mail/compose', headers: h.owner, payload: { to: 'a@b.co', subject: 'Hi', body: 'Hello' } });
    h.server.failSmtpNext = Object.assign(new Error(`535 5.7.8 rejected for ${PASSWORD}`), { code: 'EAUTH', responseCode: 535 });
    const decided = await h.hub.app.inject({ method: 'POST', url: `/api/approvals/${res.json().id}/decide`, headers: h.owner, payload: { decision: 'approve' } });
    expect(decided.json().state).toBe('failed');
    expect(decided.json().result).toMatch(/did not accept the sign-in/);
    expect(decided.body).not.toContain(PASSWORD);
    expect(h.logs.join('\n')).not.toContain(PASSWORD);
  });
});
