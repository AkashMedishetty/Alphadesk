/**
 * Inbound message triage: label (urgent / needs-reply / fyi) + optional drafted reply, which
 * becomes a pending send_whatsapp / send_email approval linked via inbox.draftApprovalId.
 * With Claude: one cheap structured-output call (effort low). Without: keyword heuristics.
 */
import { z } from 'zod';
import type { ID, InboxMessage } from '../../../shared/protocol.ts';
import type { HubContext } from '../context.ts';
import { addSpend, budgetExceeded, estimateCostUsd } from './cost.ts';
import { FALLBACK_BETA, type LlmClient } from './llm.ts';
import { TRIAGE_SYSTEM, localNow } from './prompt.ts';
import { requestEmailApproval, requestWhatsAppApproval } from './tools.ts';
import { EMAIL_RE, errorMessage, findVendor, toStrictJsonSchema, truncate } from './util.ts';

export type TriageLabel = NonNullable<InboxMessage['triage']>;

export const TriageResult = z.object({
  label: z.enum(['urgent', 'needs-reply', 'fyi']),
  summary: z.string(),
  reply: z.string().nullable(),
});
export type TriageResult = z.infer<typeof TriageResult>;

const TRIAGE_SCHEMA = toStrictJsonSchema(TriageResult);

const URGENT_RE =
  /\b(urgent|asap|emergency|immediately|right now|cancel(?:led|ling|s)?|running late|late|delay(?:ed)?|stuck|not coming|can'?t make it|cannot make it|accident|broken|broke down|problem|power cut|no power|rain(?:ing)?|missing|where are you|stranded|flat tyre|injur(?:ed|y)|fire)\b/i;
const NEEDS_REPLY_RE =
  /\?|\b(can you|could you|would you|please|pls|kindly|confirm|let me know|lmk|quote|quotation|rate|rates|available|availability|when|what time|need|invoice|payment|advance|approve|share)\b/i;

function senderName(ctx: HubContext, msg: InboxMessage): string {
  const v = (msg.vendorId && ctx.store.get('vendors', msg.vendorId)) || findVendor(ctx.store.list('vendors'), msg.from, 0.9);
  if (v) return v.name;
  const named = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(msg.from);
  return named ? named[1].trim() : '';
}

function first(name: string): string {
  const w = name.split(/\s+/)[0] ?? '';
  return /^(dj|mr|mrs|ms|dr)\.?$/i.test(w) ? name : w || 'there';
}

/** Deterministic triage used in mock mode and as a fallback when the AI call fails. */
export function heuristicTriage(ctx: HubContext, msg: InboxMessage): TriageResult {
  const text = `${msg.subject ?? ''}\n${msg.body}`;
  const name = first(senderName(ctx, msg) || 'there');
  if (URGENT_RE.test(text)) {
    return {
      label: 'urgent',
      summary: truncate(msg.body.replace(/\s+/g, ' '), 80),
      reply: `Hi ${name}, thanks for flagging this — we're on it right now and will call you in 5 minutes.`,
    };
  }
  if (NEEDS_REPLY_RE.test(text)) {
    return {
      label: 'needs-reply',
      summary: truncate(msg.body.replace(/\s+/g, ' '), 80),
      reply: `Hi ${name}, thanks for your message. We'll check and get back to you shortly.`,
    };
  }
  return { label: 'fyi', summary: truncate(msg.body.replace(/\s+/g, ' '), 80), reply: null };
}

function promptFor(ctx: HubContext, msg: InboxMessage): string {
  const vendor = msg.vendorId ? ctx.store.get('vendors', msg.vendorId) : findVendor(ctx.store.list('vendors'), msg.from, 0.9);
  const event = msg.eventId ? ctx.store.get('events', msg.eventId) : undefined;
  const attr = (k: string, v?: string) => (v ? ` ${k}="${v.replace(/"/g, "'")}"` : '');
  const body = msg.body.replace(/<\/?message[^>]*>/gi, '');
  return [
    `Now: ${localNow(ctx)}`,
    vendor ? `Sender is our vendor ${vendor.name} (${vendor.category}).` : 'Sender is not a known vendor.',
    event ? `Linked event: ${event.title} (${event.status}, starts ${event.startsAt}, venue ${event.venue ?? 'TBD'}).` : '',
    '',
    `<message${attr('channel', msg.channel)}${attr('from', msg.from)}${attr('subject', msg.subject)}>`,
    truncate(body, 6000),
    '</message>',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

async function aiTriage(ctx: HubContext, llm: LlmClient, msg: InboxMessage, model: string): Promise<TriageResult | null> {
  const res = await llm.create({
    model,
    max_tokens: 4000,
    system: TRIAGE_SYSTEM,
    messages: [{ role: 'user', content: promptFor(ctx, msg) }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: TRIAGE_SCHEMA } },
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
  });
  addSpend(ctx, estimateCostUsd(res.usage, res.model ?? model));
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  const parsed = TriageResult.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : null;
}

function emailAddress(from: string): string | undefined {
  const angle = /<([^>]+)>/.exec(from)?.[1]?.trim();
  const candidate = angle ?? from.trim();
  return EMAIL_RE.test(candidate) ? candidate : undefined;
}

/** Apply a triage result: label the message and, when there is a reply, create the draft approval. */
export function applyTriage(ctx: HubContext, msg: InboxMessage, result: TriageResult): void {
  ctx.store.patch('inbox', msg.id, { triage: result.label });
  const reply = result.reply?.trim();
  if (!reply || result.label === 'fyi') return;
  if (msg.draftApprovalId) {
    const existing = ctx.store.get('approvals', msg.draftApprovalId);
    if (existing && existing.state === 'pending') return;
  }
  const env = { ctx, userId: 'system' };
  const extra = { threadKey: msg.threadKey, inReplyTo: msg.id };
  try {
    let approvalId: ID | undefined;
    if (msg.channel === 'whatsapp') {
      const { approval } = requestWhatsAppApproval(env, {
        to: msg.vendorId ? undefined : msg.from,
        vendorId: msg.vendorId,
        text: reply,
        eventId: msg.eventId,
        extra,
      });
      approvalId = approval.id;
    } else if (msg.channel === 'email') {
      const to = emailAddress(msg.from);
      if (!to) return;
      const subject = msg.subject ? (/^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject}`) : 'Re: your message';
      const { approval } = requestEmailApproval(env, { to, subject, body: reply, eventId: msg.eventId, extra });
      approvalId = approval.id;
    }
    if (approvalId) ctx.store.patch('inbox', msg.id, { draftApprovalId: approvalId });
  } catch (err) {
    ctx.log.warn(`triage: could not draft a reply for ${msg.id}`, { error: errorMessage(err) });
  }
}

export async function triageMessage(ctx: HubContext, llm: LlmClient | undefined, messageId: ID, model: string): Promise<void> {
  const msg = ctx.store.get('inbox', messageId);
  if (!msg || msg.direction !== 'in') return;
  let result: TriageResult | null = null;
  if (llm && !budgetExceeded(ctx)) {
    try {
      result = await aiTriage(ctx, llm, msg, model);
    } catch (err) {
      ctx.log.warn(`triage: AI call failed for ${messageId}, using heuristics`, { error: errorMessage(err) });
    }
  }
  applyTriage(ctx, ctx.store.get('inbox', messageId) ?? msg, result ?? heuristicTriage(ctx, msg));
}
