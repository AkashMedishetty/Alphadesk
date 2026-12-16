/**
 * WhatsApp Business Cloud API (Meta Graph API).
 *
 * - send / sendTemplate: POST /{phone-number-id}/messages. Only approval executors call these.
 * - GET  /webhooks/whatsapp: subscription verification (hub.mode / hub.verify_token / hub.challenge).
 * - POST /webhooks/whatsapp: verifies X-Hub-Signature-256 (HMAC-SHA256 of the RAW body with the
 *   app secret), ingests inbound messages as InboxMessage and applies delivery status callbacks.
 *
 * 24-hour rule: free-form messages only deliver within 24 h of the contact's last message to you
 * (the "customer service window"). Outside it the API answers error 131047 and you must use an
 * approved template (sendTemplate). The error text is surfaced verbatim in the approval result.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ID, InboxMessage } from '../../../shared/protocol.ts';
import type { Config, HubContext } from '../context.ts';
import { IntegrationError, isRecord, readJson, redact, requestWithRetry, str, type HttpDeps } from './http.ts';
import { findVendorByPhone, soleUpcomingEventFor, toE164, waDigits } from './linking.ts';

/** The one place the Graph API version is pinned. */
export const GRAPH_API_VERSION = 'v21.0';
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
export const WEBHOOK_PATH = '/webhooks/whatsapp';

const MAX_TEXT = 4096;
/** Cap on remembered outbound message ids (for status callbacks). */
const MAX_TRACKED = 300;
const OUTBOUND_KV = 'whatsapp:outbound';
/** How far apart a send and the executor's recorded inbox row may be to be considered the same message. */
const MATCH_WINDOW_MS = 10 * 60 * 1000;

type WhatsAppConfig = NonNullable<Config['whatsapp']>;
type Delivery = NonNullable<InboxMessage['delivery']>;

interface TrackedSend {
  to: string; // E.164
  at: string; // ISO
  inboxId?: ID;
  delivery?: Delivery;
  error?: string;
}

/** Known Cloud API error codes → plain-language explanation appended to the provider message. */
const ERROR_HINTS: Record<number, string> = {
  131047:
    'More than 24 hours have passed since this contact last messaged you, so WhatsApp only allows an approved template message. Send a template (e.g. a "follow up" template) instead, or wait for them to message first.',
  131026: 'The recipient cannot receive this message (not on WhatsApp, old app version, or they have not accepted the latest terms).',
  131051: 'Unsupported message type.',
  131056: 'Too many messages to this number in a short time (pair rate limit). Wait a bit and retry.',
  130429: 'Cloud API throughput limit reached. Retry shortly.',
  131030: 'This number is not in your allowed recipient list (test numbers can only message verified recipients).',
  132000: 'Template parameter count does not match the approved template.',
  132001: 'Template does not exist in that language, or is not approved yet.',
  190: 'The WhatsApp access token is invalid or expired. Create a permanent system-user token (see docs/integrations.md).',
};

function graphError(status: number, body: unknown): IntegrationError {
  const err = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const code = typeof err?.code === 'number' ? err.code : undefined;
  const details = isRecord(err?.error_data) ? str(err.error_data.details) : undefined;
  const base = str(err?.message) ?? (typeof body === 'string' ? body.slice(0, 300) : `HTTP ${status}`);
  const parts = [`WhatsApp API error ${status}${code !== undefined ? ` (code ${code})` : ''}: ${base}`];
  if (details && details !== base) parts.push(details);
  if (code !== undefined && ERROR_HINTS[code]) parts.push(ERROR_HINTS[code]);
  return new IntegrationError('WhatsApp', parts.join(' — '), { status, code });
}

/** Constant-time check of `X-Hub-Signature-256: sha256=<hex>` against HMAC-SHA256(rawBody, appSecret). */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(m[1], 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Inbound message → display text. Returns undefined for types Orbit ignores (reactions, system). */
export function inboundText(msg: Record<string, unknown>): string | undefined {
  const type = str(msg.type);
  const part = (k: string) => (isRecord(msg[k]) ? (msg[k] as Record<string, unknown>) : undefined);
  switch (type) {
    case 'text':
      return str(part('text')?.body);
    case 'image':
    case 'video':
    case 'sticker': {
      const caption = str(part(type)?.caption);
      return caption ? `[${type}] ${caption}` : `[${type}]`;
    }
    case 'document': {
      const d = part('document');
      const name = str(d?.filename);
      const caption = str(d?.caption);
      return [`[document${name ? `: ${name}` : ''}]`, caption].filter(Boolean).join(' ');
    }
    case 'audio':
      return part('audio')?.voice ? '[voice note]' : '[audio]';
    case 'location': {
      const l = part('location');
      const label = [str(l?.name), str(l?.address)].filter(Boolean).join(', ');
      const coords = l && typeof l.latitude === 'number' && typeof l.longitude === 'number' ? `${l.latitude},${l.longitude}` : '';
      return `[location] ${[label, coords].filter(Boolean).join(' ')}`.trim();
    }
    case 'contacts':
      return '[contact card]';
    case 'button':
      return str(part('button')?.text);
    case 'interactive': {
      const i = part('interactive');
      const reply = (i && (isRecord(i.button_reply) ? i.button_reply : isRecord(i.list_reply) ? i.list_reply : undefined)) as
        | Record<string, unknown>
        | undefined;
      return str(reply?.title);
    }
    default:
      return undefined; // reaction, system, unsupported, ephemeral…
  }
}

export interface WhatsAppApi {
  enabled: true;
  send(to: string, text: string): Promise<{ messageId: string }>;
  sendTemplate(to: string, templateName: string, lang: string, params?: string[]): Promise<{ messageId: string }>;
}

export interface WhatsAppModule {
  api: WhatsAppApi;
  /** Processes a parsed webhook payload. Returns ids of newly created inbound inbox messages. */
  handleWebhook(payload: unknown): ID[];
  registerRoutes(app: FastifyInstance): Promise<void>;
}

const RANK: Record<Delivery, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

export function createWhatsApp(
  ctx: HubContext,
  cfg: WhatsAppConfig,
  http: HttpDeps,
  onInbound: (id: ID) => void,
): WhatsAppModule {
  const secrets = () => http.secrets();

  async function postMessage(payload: Record<string, unknown>): Promise<{ messageId: string }> {
    const res = await requestWithRetry(http, `${GRAPH_BASE}/${encodeURIComponent(cfg.phoneNumberId)}/messages`, {
      method: 'POST',
      service: 'WhatsApp',
      headers: { authorization: `Bearer ${cfg.token}` },
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', ...payload },
    });
    const body = await readJson(res);
    if (!res.ok) {
      const e = graphError(res.status, body);
      throw new IntegrationError('WhatsApp', redact(e.message, secrets()), { status: e.status, code: e.code });
    }
    const messages = isRecord(body) && Array.isArray(body.messages) ? body.messages : [];
    const id = isRecord(messages[0]) ? str(messages[0].id) : undefined;
    if (!id) throw new IntegrationError('WhatsApp', 'WhatsApp API returned no message id');
    track(id, String(payload.to));
    return { messageId: id };
  }

  function recipient(to: string): string {
    const digits = waDigits(to);
    if (digits.length < 8) throw new Error(`"${to}" is not a valid WhatsApp number — use international format, e.g. +919876543210`);
    return digits;
  }

  // ── outbound tracking (for status callbacks) ──
  function tracked(): Record<string, TrackedSend> {
    return ctx.store.kv.get<Record<string, TrackedSend>>(OUTBOUND_KV) ?? {};
  }
  function saveTracked(map: Record<string, TrackedSend>): void {
    const keys = Object.keys(map);
    if (keys.length > MAX_TRACKED) {
      keys.sort((a, b) => map[a].at.localeCompare(map[b].at));
      for (const k of keys.slice(0, keys.length - MAX_TRACKED)) delete map[k];
    }
    ctx.store.kv.set(OUTBOUND_KV, map);
  }
  function track(wamid: string, toDigits: string): void {
    const map = tracked();
    map[wamid] = { to: toE164(toDigits.startsWith('+') ? toDigits : `+${toDigits}`), at: ctx.now().toISOString() };
    saveTracked(map);
  }

  /**
   * The approval executor records the outbound inbox row *after* send() returns, so the row is
   * linked lazily: the newest outbound WhatsApp row to the same number, near the send time,
   * not yet claimed by another wamid.
   */
  function resolveInboxRow(wamid: string, t: TrackedSend): InboxMessage | undefined {
    if (t.inboxId) return ctx.store.get('inbox', t.inboxId);
    const byExternal = ctx.store.list('inbox', { channel: 'whatsapp', externalId: wamid });
    if (byExternal[0]) return byExternal[0];
    const sentAt = Date.parse(t.at);
    const candidates = ctx.store
      .list('inbox', { channel: 'whatsapp', direction: 'out' })
      .filter((m) => !m.externalId && m.to && toE164(m.to) === t.to)
      .filter((m) => Math.abs(Date.parse(m.receivedAt) - sentAt) <= MATCH_WINDOW_MS)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    return candidates[0];
  }

  function applyStatus(s: Record<string, unknown>): void {
    const wamid = str(s.id);
    const status = str(s.status) as Delivery | undefined;
    if (!wamid || !status || !(status in RANK)) return;
    const map = tracked();
    const t = map[wamid];
    let error: string | undefined;
    if (status === 'failed' && Array.isArray(s.errors) && isRecord(s.errors[0])) {
      const e = s.errors[0];
      const code = typeof e.code === 'number' ? e.code : undefined;
      const details = isRecord(e.error_data) ? str(e.error_data.details) : undefined;
      error = [str(e.title) ?? str(e.message) ?? 'Delivery failed', details, code !== undefined ? ERROR_HINTS[code] : undefined]
        .filter(Boolean)
        .join(' — ');
    }
    if (!t) {
      // Not sent by this hub (or forgotten) — still surface hard failures for messages we stored.
      const row = ctx.store.list('inbox', { channel: 'whatsapp', externalId: wamid })[0];
      if (row) updateRow(row, status, error);
      return;
    }
    // Never downgrade (callbacks can arrive out of order); 'failed' always wins.
    if (t.delivery && RANK[status] < RANK[t.delivery]) return;
    t.delivery = status;
    if (error) t.error = error;
    const row = resolveInboxRow(wamid, t);
    if (row) {
      t.inboxId = row.id;
      updateRow(row, status, error, wamid);
    }
    map[wamid] = t;
    saveTracked(map);
    if (status === 'failed') {
      ctx.notify.notice({
        level: 'warn',
        title: `WhatsApp to ${t.to} failed`,
        body: error ?? 'WhatsApp reported the message as failed.',
        href: row ? `/inbox/${row.id}` : undefined,
      });
    }
  }

  function updateRow(row: InboxMessage, status: Delivery, error: string | undefined, wamid?: string): void {
    if (row.delivery && row.delivery !== 'failed' && RANK[status] < RANK[row.delivery]) return;
    ctx.store.patch('inbox', row.id, {
      delivery: status,
      ...(wamid && !row.externalId ? { externalId: wamid } : {}),
      ...(error ? { deliveryError: error } : {}),
    });
  }

  function ingestMessage(msg: Record<string, unknown>, contacts: unknown[]): ID | undefined {
    const wamid = str(msg.id);
    const fromRaw = str(msg.from);
    if (!wamid || !fromRaw) return undefined;
    const text = inboundText(msg);
    if (text === undefined) return undefined;
    // Meta retries deliveries; never store the same wamid twice.
    if (ctx.store.list('inbox', { channel: 'whatsapp', externalId: wamid }).length > 0) return undefined;
    const phone = toE164(fromRaw.startsWith('+') ? fromRaw : `+${fromRaw}`);
    const vendor = findVendorByPhone(ctx.store, phone);
    const eventId = vendor ? soleUpcomingEventFor(ctx.store, vendor.id, ctx.now()) : undefined;
    const profile = contacts.find((c) => isRecord(c) && str(c.wa_id) === fromRaw);
    const profileName = isRecord(profile) && isRecord(profile.profile) ? str(profile.profile.name) : undefined;
    const ts = Number(msg.timestamp);
    const receivedAt = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : ctx.now().toISOString();
    const stored = ctx.store.put('inbox', {
      channel: 'whatsapp',
      direction: 'in',
      from: phone,
      to: undefined,
      // WhatsApp has no subject; show the sender's profile name when they are not a known vendor.
      subject: vendor ? undefined : profileName,
      body: text,
      threadKey: phone,
      vendorId: vendor?.id,
      eventId,
      read: false,
      receivedAt,
      externalId: wamid,
    });
    // Track the customer-service window (last inbound per number) for the UI / docs.
    ctx.store.kv.set(`whatsapp:lastInbound:${phone}`, receivedAt);
    return stored.id;
  }

  function handleWebhook(payload: unknown): ID[] {
    const created: ID[] = [];
    if (!isRecord(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) return created;
    for (const entry of payload.entry) {
      if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
      for (const change of entry.changes) {
        if (!isRecord(change) || change.field !== 'messages' || !isRecord(change.value)) continue;
        const value = change.value;
        const meta = isRecord(value.metadata) ? value.metadata : undefined;
        // Ignore events for other numbers on the same WABA.
        if (meta && str(meta.phone_number_id) && str(meta.phone_number_id) !== cfg.phoneNumberId) continue;
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        if (Array.isArray(value.messages)) {
          for (const m of value.messages) {
            if (!isRecord(m)) continue;
            try {
              const id = ingestMessage(m, contacts);
              if (id) created.push(id);
            } catch (err) {
              ctx.log.error('whatsapp: failed to store inbound message', redact(String(err), secrets()));
            }
          }
        }
        if (Array.isArray(value.statuses)) {
          for (const s of value.statuses) {
            if (!isRecord(s)) continue;
            try {
              applyStatus(s);
            } catch (err) {
              ctx.log.error('whatsapp: failed to apply status', redact(String(err), secrets()));
            }
          }
        }
      }
    }
    for (const id of created) onInbound(id);
    return created;
  }

  let warnedNoSecret = false;

  async function registerRoutes(app: FastifyInstance): Promise<void> {
    // Encapsulated scope: the raw-body parser below only applies to the webhook routes.
    await app.register(async (scope) => {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

      scope.get(WEBHOOK_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
        const q = (req.query ?? {}) as Record<string, string | undefined>;
        const mode = q['hub.mode'];
        const token = q['hub.verify_token'];
        const challenge = q['hub.challenge'];
        if (mode === 'subscribe' && cfg.verifyToken && token && safeEqual(token, cfg.verifyToken) && challenge !== undefined) {
          ctx.log.info('whatsapp: webhook verified by Meta');
          return reply.code(200).type('text/plain').send(challenge);
        }
        return reply.code(403).type('text/plain').send('Forbidden');
      });

      scope.post(WEBHOOK_PATH, async (req: FastifyRequest, reply: FastifyReply) => {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : '');
        if (cfg.appSecret) {
          const sig = req.headers['x-hub-signature-256'];
          if (!verifySignature(raw, Array.isArray(sig) ? sig[0] : sig, cfg.appSecret)) {
            ctx.log.warn('whatsapp: rejected webhook with a bad or missing signature');
            return reply.code(401).send({ error: 'invalid signature' });
          }
        } else if (!cfg.allowUnsigned) {
          // Unsigned webhooks would let anyone forge vendor messages (and feed text to the AI).
          if (!warnedNoSecret) {
            warnedNoSecret = true;
            ctx.log.warn('whatsapp: WHATSAPP_APP_SECRET is not set — refusing webhook POSTs (set it, or WHATSAPP_ALLOW_UNSIGNED=1 for local testing)');
          }
          return reply.code(503).send({ error: 'webhook signature verification is not configured' });
        } else if (!warnedNoSecret) {
          warnedNoSecret = true;
          ctx.log.warn('whatsapp: WHATSAPP_ALLOW_UNSIGNED=1 — webhook signatures are NOT verified');
        }
        let payload: unknown;
        try {
          payload = JSON.parse(raw.toString('utf8'));
        } catch {
          return reply.code(400).send({ error: 'invalid JSON' });
        }
        handleWebhook(payload);
        // Always 200 quickly so Meta does not retry; processing errors are logged above.
        return reply.code(200).send({ ok: true });
      });
    });
  }

  const api: WhatsAppApi = {
    enabled: true,
    async send(to, text) {
      const body = text.trim();
      if (!body) throw new Error('WhatsApp message text is empty');
      if (body.length > MAX_TEXT) throw new Error(`WhatsApp text messages are limited to ${MAX_TEXT} characters (got ${body.length})`);
      return postMessage({
        to: recipient(to),
        type: 'text',
        text: { preview_url: /https?:\/\//i.test(body), body },
      });
    },
    async sendTemplate(to, templateName, lang, params = []) {
      if (!templateName.trim()) throw new Error('Template name is required');
      const template: Record<string, unknown> = { name: templateName.trim(), language: { code: lang || 'en' } };
      if (params.length > 0) {
        template.components = [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) }];
      }
      return postMessage({ to: recipient(to), type: 'template', template });
    },
  };

  return { api, handleWebhook, registerRoutes };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
