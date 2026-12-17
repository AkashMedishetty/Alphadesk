/**
 * Integrations entry point: builds the IntegrationRegistry the AI uses as tools, the webhook
 * routes, and the pollers. Each integration is `enabled:true` only when its config exists;
 * otherwise it is an `enabled:false` object whose methods throw a clear "not configured" error.
 *
 * Boot (hub core) MUST wire inbound triage after creating the orchestrator:
 *   const integ = createIntegrations(ctx); ctx.integrations = integ.registry;
 *   const ai = createOrchestrator(ctx);
 *   integ.onInbound?.((id) => void ai.triage(id).catch((e) => log.warn('triage failed', e)));
 */
import type { FastifyInstance } from 'fastify';
import type { ID } from '../../../shared/protocol.ts';
import type { CreateIntegrations, HubContext, IntegrationRegistry, Logger } from '../context.ts';
import { createCalendar, createGmail, GoogleAuth, type GmailModule } from './google.ts';
import { errorMessage, NotConfiguredError, realSleep, redact, type FetchLike, type HttpDeps } from './http.ts';
import { createMail, type MailModule, type MailModuleOptions } from './mail.ts';
import { createWhatsApp, WEBHOOK_PATH, type WhatsAppModule } from './whatsapp.ts';

export const GMAIL_POLL_MS = 2 * 60 * 1000;

export interface IntegrationsOptions {
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** Gmail poll interval (default 2 min). */
  gmailPollMs?: number;
  /** IMAP/SMTP mail: backends (tests swap in fakes), poll interval. */
  mail?: MailModuleOptions;
}

export interface IntegrationsHandle extends ReturnType<CreateIntegrations> {
  onInbound: (cb: (messageId: ID) => void) => void;
  /** Exposed for tests / manual "check now". */
  whatsapp?: WhatsAppModule;
  gmail?: GmailModule;
  mail: MailModule;
}

function disabledWhatsApp(): NonNullable<IntegrationRegistry['whatsapp']> {
  const fail = async (): Promise<never> => {
    throw new NotConfiguredError('WhatsApp', 'WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID');
  };
  return { enabled: false, send: fail, sendTemplate: fail };
}

function disabledEmail(): NonNullable<IntegrationRegistry['email']> {
  const fail = async (): Promise<never> => {
    throw new NotConfiguredError('Email', 'a mail account (Mail app on the tablet, or ORBIT_MAIL_*), or GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN');
  };
  return { enabled: false, send: fail, search: fail };
}

function disabledCalendar(): NonNullable<IntegrationRegistry['calendar']> {
  const fail = async (): Promise<never> => {
    throw new NotConfiguredError('Google Calendar', 'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN');
  };
  return { enabled: false, list: fail, create: fail };
}

/** Logger wrapper that redacts secrets from every message and extra. */
function redactingLogger(log: Logger, secrets: () => string[]): Logger {
  const clean = (extra: unknown): unknown => {
    if (extra === undefined) return undefined;
    const text = extra instanceof Error ? errorMessage(extra) : typeof extra === 'string' ? extra : JSON.stringify(extra);
    return redact(text ?? '', secrets());
  };
  return {
    info: (m, e) => log.info(redact(m, secrets()), clean(e)),
    warn: (m, e) => log.warn(redact(m, secrets()), clean(e)),
    error: (m, e) => log.error(redact(m, secrets()), clean(e)),
  };
}

export function createIntegrationsWith(ctx: HubContext, opts: IntegrationsOptions = {}): IntegrationsHandle {
  const { whatsapp: waCfg, google: gCfg } = ctx.config;
  let googleAuth: GoogleAuth | undefined;
  let mail: MailModule | undefined;
  const secrets = (): string[] =>
    [
      ...(mail?.secrets() ?? []),
      waCfg?.token,
      waCfg?.appSecret,
      waCfg?.verifyToken,
      gCfg?.clientSecret,
      gCfg?.refreshToken,
      googleAuth?.currentToken(),
    ].filter((s): s is string => typeof s === 'string' && s.length > 0);

  const http: HttpDeps = {
    fetch: opts.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    sleep: opts.sleep ?? realSleep,
    secrets,
  };
  const log = redactingLogger(ctx.log, secrets);
  const mctx: HubContext = { ...ctx, log };

  let inboundCb: ((id: ID) => void) | undefined;
  let warnedNoHook = false;
  const emitInbound = (id: ID) => {
    if (!inboundCb) {
      if (!warnedNoHook) {
        warnedNoHook = true;
        log.warn('integrations: inbound message stored but no triage hook is wired (call integ.onInbound)');
      }
      return;
    }
    try {
      inboundCb(id);
    } catch (err) {
      log.error('integrations: inbound hook threw', err);
    }
  };

  const registry: IntegrationRegistry = {};
  let whatsapp: WhatsAppModule | undefined;
  let gmail: GmailModule | undefined;

  if (waCfg) {
    whatsapp = createWhatsApp(mctx, waCfg, http, emitInbound);
    registry.whatsapp = whatsapp.api;
    if (!waCfg.verifyToken) log.warn('whatsapp: WHATSAPP_VERIFY_TOKEN is empty — Meta webhook verification will be refused');
  } else {
    registry.whatsapp = disabledWhatsApp();
  }

  if (gCfg) {
    googleAuth = new GoogleAuth(gCfg, http, ctx.now);
    gmail = createGmail(mctx, googleAuth, http, emitInbound);
    registry.calendar = createCalendar(mctx, gCfg, googleAuth, http);
  } else {
    registry.calendar = disabledCalendar();
  }

  // Email: an IMAP/SMTP account (set on a device or via ORBIT_MAIL_*) wins over the Gmail API. The
  // account can change at runtime (PUT /api/mail/account), so the registry entry is resolved per read.
  mail = createMail(mctx, emitInbound, opts.mail);
  const mailModule = mail;
  const noEmail = disabledEmail();
  Object.defineProperty(registry, 'email', {
    enumerable: true,
    configurable: true,
    get: () => (mailModule.configured() ? mailModule.api : (gmail?.api ?? noEmail)),
  });

  const pollMs = opts.gmailPollMs ?? GMAIL_POLL_MS;
  let timer: NodeJS.Timeout | undefined;
  let running = false;

  const scheduleGmail = (delay: number) => {
    if (!running || !gmail) return;
    timer = setTimeout(async () => {
      try {
        // The same mailbox over IMAP would ingest every message twice.
        if (mailModule.configured()) return;
        const ids = await gmail!.pollOnce();
        if (ids.length) log.info(`gmail: ${ids.length} new message(s)`);
      } catch (err) {
        log.warn('gmail: poll failed', err);
      } finally {
        scheduleGmail(pollMs);
      }
    }, delay);
    timer.unref?.();
  };

  return {
    registry,
    whatsapp,
    gmail,
    mail: mailModule,
    onInbound(cb) {
      inboundCb = cb;
    },
    async routes(app: FastifyInstance) {
      await mailModule.registerRoutes(app);
      if (whatsapp) {
        await whatsapp.registerRoutes(app);
        return;
      }
      const notConfigured = async (_req: unknown, reply: import('fastify').FastifyReply) =>
        reply.code(404).send({ error: 'WhatsApp integration is not configured on this hub' });
      app.get(WEBHOOK_PATH, notConfigured);
      app.post(WEBHOOK_PATH, notConfigured);
    },
    async start() {
      if (running) return;
      running = true;
      const on = [waCfg && 'WhatsApp', mailModule.configured() && `Mail (${mailModule.status().email})`, gCfg && 'Gmail', gCfg && 'Google Calendar'].filter(Boolean);
      log.info(`integrations: ${on.length ? on.join(', ') : 'none configured'}`);
      await mailModule.start();
      // First Gmail poll soon after boot (non-blocking), then every pollMs.
      scheduleGmail(Math.min(5_000, pollMs));
    },
    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = undefined;
      await mailModule.stop();
    },
  };
}

export const createIntegrations: CreateIntegrations = (ctx) => createIntegrationsWith(ctx);
