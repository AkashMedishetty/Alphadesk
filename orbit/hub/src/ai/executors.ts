/**
 * Approval executors — the ONLY code paths that send messages, write calendars, run commands
 * on devices or start paid agent sessions. Hub core calls them after a human approves.
 * `editedText` (the human's edit of `editableText`) always wins over the drafted text.
 */
import type { Approval, Channel, ID } from '../../../shared/protocol.ts';
import type { HubContext, Orchestrator } from '../context.ts';
import { approvedDeviceRequest } from '../util/device-actions.ts';
import { truncate } from './util.ts';

export const NOT_SENT_NOTE = '(not sent — integration not configured)';

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function finalText(approval: Approval, editedText: string | undefined, fallbackKey: string): string {
  if (editedText !== undefined && editedText.trim().length > 0) return editedText;
  const fromPayload = str(approval.payload[fallbackKey]);
  return approval.editableText ?? fromPayload ?? '';
}

function recordOutbound(
  ctx: HubContext,
  m: {
    channel: Channel;
    to: string;
    cc?: string;
    from?: string;
    subject?: string;
    body: string;
    threadKey: string;
    eventId?: ID;
    vendorId?: ID;
    externalId?: string;
    attachments?: number;
  },
): void {
  ctx.store.put('inbox', {
    channel: m.channel,
    direction: 'out',
    from: m.from ?? 'Orbit',
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    externalId: m.externalId,
    attachments: m.attachments,
    body: m.body,
    threadKey: m.threadKey,
    eventId: m.eventId,
    vendorId: m.vendorId,
    read: true,
    receivedAt: ctx.now().toISOString(),
  });
}

export function registerExecutors(ctx: HubContext, orchestrator: () => Orchestrator): void {
  ctx.approvals.registerExecutor('send_whatsapp', async (approval, editedText) => {
    const to = str(approval.payload.to);
    if (!to) throw new Error('payload.to missing');
    const text = finalText(approval, editedText, 'text');
    if (!text.trim()) throw new Error('Message text is empty');
    const eventId = str(approval.payload.eventId) ?? approval.eventId;
    const vendorId = str(approval.payload.vendorId);
    const threadKey = str(approval.payload.threadKey) ?? to;
    const wa = ctx.integrations.whatsapp;
    if (wa?.enabled) {
      const { messageId } = await wa.send(to, text);
      recordOutbound(ctx, { channel: 'whatsapp', to, body: text, threadKey, eventId, vendorId });
      return `Sent WhatsApp to ${to} (${messageId})`;
    }
    recordOutbound(ctx, { channel: 'whatsapp', to, body: `${text}\n\n${NOT_SENT_NOTE}`, threadKey, eventId, vendorId });
    return `Not sent — WhatsApp is not configured. Recorded in the inbox for ${to}.`;
  });

  ctx.approvals.registerExecutor('send_email', async (approval, editedText) => {
    const to = str(approval.payload.to);
    if (!to) throw new Error('payload.to missing');
    const subject = str(approval.payload.subject) ?? '(no subject)';
    const body = finalText(approval, editedText, 'body');
    if (!body.trim()) throw new Error('Email body is empty');
    const eventId = str(approval.payload.eventId) ?? approval.eventId;
    const vendorId = str(approval.payload.vendorId);
    const threadKey = str(approval.payload.threadKey) ?? `email:${to.toLowerCase()}`;
    const mail = ctx.integrations.email;
    if (mail?.enabled && mail.sendMail) {
      // IMAP/SMTP: Cc, threading headers and forwarded attachments; the Message-ID becomes the
      // recorded message's externalId so the Sent-folder sync recognises it.
      const cc = str(approval.payload.cc);
      const sent = await mail.sendMail({
        to,
        cc,
        subject,
        body,
        inReplyTo: str(approval.payload.inReplyTo),
        forwardOf: str(approval.payload.forwardOf),
      });
      recordOutbound(ctx, {
        channel: 'email',
        to,
        cc,
        from: sent.from,
        subject,
        body,
        threadKey: sent.threadKey ?? threadKey,
        eventId,
        vendorId,
        externalId: sent.messageId,
      });
      return `Sent email to ${to}${cc ? ` (cc ${cc})` : ''}`;
    }
    if (mail?.enabled) {
      const { messageId } = await mail.send(to, subject, body);
      recordOutbound(ctx, { channel: 'email', to, subject, body, threadKey, eventId, vendorId });
      return `Sent email to ${to} (${messageId})`;
    }
    recordOutbound(ctx, { channel: 'email', to, subject, body: `${body}\n\n${NOT_SENT_NOTE}`, threadKey, eventId, vendorId });
    return `Not sent — email is not configured. Recorded in the inbox for ${to}.`;
  });

  ctx.approvals.registerExecutor('create_calendar_event', async (approval) => {
    const cal = ctx.integrations.calendar;
    if (!cal?.enabled) throw new Error('Google Calendar is not connected');
    const title = str(approval.payload.title);
    const start = str(approval.payload.start);
    const end = str(approval.payload.end);
    if (!title || !start || !end) throw new Error('payload needs title, start and end');
    const { id } = await cal.create({
      title,
      start,
      end,
      location: str(approval.payload.location),
      description: str(approval.payload.description),
    });
    return `Added "${title}" to Google Calendar (${id})`;
  });

  ctx.approvals.registerExecutor('run_on_device', async (approval, editedText) => {
    // Strict: only the approved action + its schema-checked args (with the human's edit) are sent.
    const { deviceId, action, args } = approvedDeviceRequest(approval.payload, editedText);
    const result = await ctx.helpers.request(deviceId, action, args, action === 'run' ? 120_000 : 15_000);
    const text = typeof result === 'string' ? result : JSON.stringify(result ?? 'ok');
    return truncate(text, 4000);
  });

  // 'other' approvals carry an `op`. Today: vendor contact changes the AI proposed (a changed phone or
  // email redirects every later approved send, so a human confirms the exact diff).
  ctx.approvals.registerExecutor('other', async (approval) => {
    if (approval.payload.op !== 'update_vendor_contact') throw new Error(`Unknown operation "${String(approval.payload.op)}"`);
    const vendorId = str(approval.payload.vendorId);
    const vendor = vendorId ? ctx.store.get('vendors', vendorId) : undefined;
    if (!vendor) throw new Error('Vendor no longer exists');
    const patch: { phone?: string; email?: string; updatedAt: string } = { updatedAt: ctx.now().toISOString() };
    if (str(approval.payload.phone)) patch.phone = str(approval.payload.phone);
    if (str(approval.payload.email)) patch.email = str(approval.payload.email);
    ctx.store.patch('vendors', vendor.id, patch);
    return `Updated contact for ${vendor.name}`;
  });

  ctx.approvals.registerExecutor('agent_session', async (approval, editedText) => {
    const title = str(approval.payload.title) ?? approval.title;
    const goal = editedText?.trim() ? editedText : (str(approval.payload.goal) ?? approval.editableText ?? approval.summary);
    const commandId = approval.commandId;
    const sessionId = await orchestrator().sessions.start({ title, goal, commandId });
    ctx.store.patch('approvals', approval.id, { payload: { ...approval.payload, goal, sessionId } });
    if (commandId && ctx.store.get('commands', commandId)) ctx.store.patch('commands', commandId, { sessionId });
    return `Started agent session "${title}"`;
  });
}
