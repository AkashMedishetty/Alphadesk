/**
 * Mock AI: a deterministic, rule-based planner used when no ANTHROPIC_API_KEY is configured.
 * It routes the command to an intent, runs the SAME tools the Claude orchestrator uses (so the
 * approval gate is identical), and streams a markdown answer word by word.
 */
import type { AgencyEvent, Command, ID, Vendor } from '../../../shared/protocol.ts';
import type { HubContext } from '../context.ts';
import { buildOverview, executeTool, type ToolEnv } from './tools.ts';
import { formatWhen, parseWhen } from './timeparse.ts';
import { EMAIL_RE, PHONE_RE, findEvent, findEventMention, findVendor, sleep, truncate } from './util.ts';

export type Intent =
  | { kind: 'reminder'; body: string }
  | { kind: 'overview'; scope: 'today' | 'week' }
  | { kind: 'event_status'; query: string }
  | { kind: 'vendor_late'; vendor: string; event?: string; minutes?: number }
  | { kind: 'whatsapp'; to: string; body?: string; connector?: string }
  | { kind: 'email'; to: string; body: string; connector?: string }
  | { kind: 'session'; text: string }
  | { kind: 'help' };

const DUR = String.raw`(\d+)\s*(?:min(?:ute)?s?|m|mins)`;

/** Pure intent router (exported for tests). */
export function routeIntent(raw: string): Intent {
  const text = raw.trim().replace(/\s+/g, ' ').replace(/^(?:hey\s+)?orbit[,:]?\s+/i, '').replace(/^please\s+/i, '');

  const remind = /^(?:can you\s+|could you\s+)?(?:remind me|set (?:a |me a )?reminder|reminder)\b[\s,:]*(.*)$/i.exec(text);
  if (remind) return { kind: 'reminder', body: remind[1].replace(/^(?:to|that|about)\s+/i, '') };

  const email =
    /^(?:draft|send|write|compose)?\s*(?:an?\s+)?e-?mail\s+(?:to\s+)?(.+?)(?:\s*[:–—]\s*|\s*,\s*|\s+(about|re|regarding|saying|asking|telling|that)\s+)(.+)$/i.exec(text);
  if (email) return { kind: 'email', to: email[1].trim(), connector: email[2]?.toLowerCase(), body: email[3].trim() };

  const wa =
    /^(?:draft|send|write)\s+(?:an?\s+)?(?:whats\s?app|wa|message|msg|text)(?:\s+message)?\s+to\s+(.+?)(?:\s*[:–—]\s*|\s*,\s*|\s+(saying|that says|that|to say|asking|telling|about|re)\s+)(.+)$/i.exec(text) ??
    /^(?:whats\s?app|message|text|ping)\s+(?!me\b)(.+?)(?:\s*[:–—]\s*|\s*,\s*|\s+(saying|that|to say|asking|telling|about)\s+)(.+)$/i.exec(text);
  if (wa) return { kind: 'whatsapp', to: wa[1].trim(), connector: wa[2]?.toLowerCase(), body: wa[3].trim() };
  const waBare = /^(?:draft|send|write)\s+(?:an?\s+)?(?:whats\s?app|wa)(?:\s+message)?\s+to\s+(.+)$/i.exec(text);
  if (waBare) return { kind: 'whatsapp', to: waBare[1].trim() };

  if (
    /\b(?:run|start|kick\s*off|launch|spin\s*up|do|set\s*up)\s+(?:an?\s+|the\s+|new\s+|another\s+)*(?:simulation|sim|test(?:s|\s+run)?|build|session|agent|load\s+test|dry\s*run)\b/i.test(text) ||
    /^(?:start|new|open)\s+(?:an?\s+)?(?:agent\s+)?session\b/i.test(text) ||
    /^(?:simulate|build|test)\s+\S/i.test(text)
  ) {
    return { kind: 'session', text };
  }

  const late = new RegExp(
    String.raw`^(?:the\s+)?(.+?)\s+(?:is|are|'s)\s+(?:running\s+)?(?:${DUR}\s+)?late(?:\s+by\s+${DUR}|\s+${DUR})?(?:\s+(?:for|to|at|on)\s+(?:the\s+)?(.+?))?[.!]*$`,
    'i',
  ).exec(text);
  if (late) {
    const minutes = Number(late[2] ?? late[3] ?? late[4]);
    return { kind: 'vendor_late', vendor: late[1].trim(), event: late[5]?.trim(), minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : undefined };
  }

  const status =
    /\b(?:what'?s|what is|whats|anything|what are the)\s+(?:still\s+)?(?:blocked|blocking|pending|open|outstanding|left|stuck|remaining|issues|blockers)\s+(?:on|for|with|at|in)\s+(?:the\s+)?(.+?)[?.!]*$/i.exec(text) ??
    /^(?:status|issues|blockers|open items)\s+(?:of|for|on)\s+(?:the\s+)?(.+?)[?.!]*$/i.exec(text);
  if (status) return { kind: 'event_status', query: status[1].trim() };

  if (
    /\b(?:what'?s|what is|whats|anything)\s+(?:on|happening|up|planned|scheduled|due|going on)\b/i.test(text) ||
    /\b(?:agenda|overview|brief(?:ing)?|my day|my week|schedule|what do i have|what needs me|needs my attention)\b/i.test(text) ||
    /^(?:today|this week|tomorrow)\??$/i.test(text)
  ) {
    return { kind: 'overview', scope: /\b(?:this|the|next)\s+week\b|\bweek\b/i.test(text) ? 'week' : 'today' };
  }
  return { kind: 'help' };
}

// ───────────────────────────── runner ─────────────────────────────

interface Runner {
  env: ToolEnv;
  /** Run a tool through the validated path, record a step, return its parsed JSON (or null on error). */
  call<T = Record<string, unknown>>(name: string, input: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false; error: string }>;
}

function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  if (!t) return t;
  const c = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : c + '.';
}

/** How to greet a vendor: "Anaya" for "Frames by Anaya", "DJ Kabir", "Spice Route Caterers team". */
export function greetingName(name: string): string {
  const by = /\bby\s+(\S+)/i.exec(name);
  if (by) return by[1];
  const words = name.trim().split(/\s+/);
  if (/^(dj|mr|mrs|ms|dr)\.?$/i.test(words[0] ?? '')) return words.slice(0, 2).join(' ');
  return words.length > 1 ? `${name.trim()} team` : name.trim();
}

const firstName = greetingName;

function localTime(ctx: HubContext, isoDate: string): string {
  return formatWhen(new Date(isoDate), ctx.now(), ctx.config.timezone);
}

async function doReminder(r: Runner, body: string): Promise<string> {
  const { ctx } = r.env;
  const parsed = parseWhen(body, ctx.now(), ctx.config.timezone);
  const at = parsed?.at ?? new Date(ctx.now().getTime() + 3600_000);
  const text = sentence((parsed ? parsed.rest : body) || 'Check in').replace(/\.$/, '');
  const res = await r.call<{ reminder: { dueAt: string; repeat?: string } }>('create_reminder', {
    text,
    dueAt: at.toISOString(),
    ...(parsed?.repeat ? { repeat: parsed.repeat } : {}),
  });
  if (!res.ok) return `I couldn't set that reminder: ${res.error}`;
  const w = localTime(ctx, res.data.reminder.dueAt);
  const rep = parsed?.repeat ? `, repeating ${parsed.repeat}` : '';
  const note = parsed ? '' : '\n\n_No time given, so I set it for an hour from now — tell me if you want a different time._';
  return `Done — I'll remind you **${w}**${rep}: ${text}.${note}`;
}

function eventLine(ctx: HubContext, e: { title: string; startsAt: string; status: string; venue?: string; issues: string[] }): string {
  const live = e.status === 'live' ? ' — **live now**' : ` — ${localTime(ctx, e.startsAt)}`;
  const issues = e.issues.length ? ` · ⚠ ${e.issues.join('; ')}` : '';
  return `- **${e.title}**${live}${e.venue ? ` · ${e.venue.split(',')[0]}` : ''}${issues}`;
}

async function doOverview(r: Runner, scope: 'today' | 'week'): Promise<string> {
  const { ctx } = r.env;
  const res = await r.call<ReturnType<typeof buildOverview>>('get_overview', {});
  if (!res.ok) return `I couldn't load the overview: ${res.error}`;
  const o = res.data;
  const today = o.events.filter((e) => e.today);
  const later = o.events.filter((e) => !e.today);
  const out: string[] = [];
  out.push(`**Today**`);
  out.push(today.length ? today.map((e) => eventLine(ctx, e)).join('\n') : '- No events today.');
  if (o.nextUp.length) {
    out.push('', '**Next up**');
    for (const n of o.nextUp.slice(0, 4)) {
      out.push(`- ${localTime(ctx, n.at).replace(/^today /, '')} ${n.title}${n.owner ? ` (${n.owner})` : ''}${n.delayedMin ? ` · running ${n.delayedMin} min late` : ''}`);
    }
  }
  if (later.length && (scope === 'week' || today.length < 3)) {
    out.push('', scope === 'week' ? '**This week**' : '**Coming up**');
    out.push(later.slice(0, scope === 'week' ? 10 : 4).map((e) => eventLine(ctx, e)).join('\n'));
  }
  const needs: string[] = [];
  if (o.approvals.length) needs.push(`${o.approvals.length} approval${o.approvals.length > 1 ? 's' : ''} waiting (${o.approvals.slice(0, 3).map((a) => a.title).join(', ')})`);
  if (o.reminders.length) {
    const overdue = o.reminders.filter((x) => x.overdue).length;
    needs.push(`${o.reminders.length} reminder${o.reminders.length > 1 ? 's' : ''} due today${overdue ? ` (${overdue} overdue)` : ''}: ${o.reminders.slice(0, 3).map((x) => x.text).join('; ')}`);
  }
  if (o.urgentInbox.length) needs.push(`${o.urgentInbox.length} message${o.urgentInbox.length > 1 ? 's' : ''} need a reply (latest from ${o.urgentInbox[0].from})`);
  if (o.liveSessions.length) needs.push(`${o.liveSessions.length} agent session${o.liveSessions.length > 1 ? 's' : ''} active`);
  if (needs.length) out.push('', '**Needs you**', ...needs.map((n) => `- ${n}`));
  return out.join('\n');
}

async function doEventStatus(r: Runner, query: string): Promise<string> {
  const { ctx } = r.env;
  const events = ctx.store.list('events');
  const ev = findEvent(events, query);
  if (!ev) {
    const upcoming = events
      .filter((e) => e.status !== 'done' && e.status !== 'cancelled')
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
      .slice(0, 5)
      .map((e) => `- ${e.title}`);
    return `I couldn't find an event matching "${query}".${upcoming.length ? `\n\nUpcoming events:\n${upcoming.join('\n')}` : ''}`;
  }
  const res = await r.call<{
    event: AgencyEvent;
    runsheet: Array<{ at: string; title: string; owner?: string; done: boolean; delayedMin?: number }>;
    pendingApprovals: Array<{ title: string }>;
  }>('get_event', { id: ev.id });
  if (!res.ok) return `I couldn't open ${ev.title}: ${res.error}`;
  const { event, runsheet, pendingApprovals } = res.data;
  const delayed = runsheet.filter((x) => !x.done && x.delayedMin);
  const next = runsheet.filter((x) => !x.done && Date.parse(x.at) >= ctx.now().getTime() - 15 * 60_000).slice(0, 3);
  const out: string[] = [`**${event.title}** — ${event.status}, ${localTime(ctx, event.startsAt)}`];
  if (!event.issues.length && !delayed.length && !pendingApprovals.length) {
    out.push('', 'Nothing blocked — no open issues or pending approvals. ✅');
  } else {
    if (event.issues.length) out.push('', '**Open issues**', ...event.issues.map((i) => `- ${i}`));
    if (delayed.length) out.push('', '**Running late**', ...delayed.map((d) => `- ${d.title} (+${d.delayedMin} min)`));
    if (pendingApprovals.length) out.push('', '**Waiting on your approval**', ...pendingApprovals.map((a) => `- ${a.title}`));
  }
  if (next.length) out.push('', '**Next on the run-sheet**', ...next.map((n) => `- ${localTime(ctx, n.at)} ${n.title}${n.owner ? ` (${n.owner})` : ''}`));
  return out.join('\n');
}

function pickEventForVendor(ctx: HubContext, vendor: Vendor, query?: string): AgencyEvent | undefined {
  const events = ctx.store.list('events').filter((e) => e.status !== 'done' && e.status !== 'cancelled');
  if (query) {
    const e = findEvent(events, query);
    if (e) return e;
  }
  const withVendor = events.filter((e) => e.vendorIds.includes(vendor.id));
  const live = withVendor.find((e) => e.status === 'live');
  if (live) return live;
  const now = ctx.now().getTime();
  return withVendor
    .filter((e) => Date.parse(e.endsAt ?? e.startsAt) >= now - 6 * 3600_000)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
}

async function doVendorLate(r: Runner, intent: Extract<Intent, { kind: 'vendor_late' }>): Promise<string> {
  const { ctx } = r.env;
  const vendor = findVendor(ctx.store.list('vendors'), intent.vendor);
  if (!vendor) return `I couldn't find a vendor matching "${intent.vendor}". Add them under Vendors (with a WhatsApp number) and ask again.`;
  const event = pickEventForVendor(ctx, vendor, intent.event);
  const mins = intent.minutes;
  const out: string[] = [];
  if (event) {
    const issue = `${vendor.name} running late${mins ? ` (~${mins} min)` : ''}`;
    const res = await r.call('add_event_issue', { eventId: event.id, issue });
    if (res.ok) out.push(`Flagged on **${event.title}**: ${issue}.`);
    const item = ctx.store
      .list('runsheet', { eventId: event.id, done: false })
      .filter((x) => x.vendorId === vendor.id)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
    if (item && mins) {
      const up = await r.call('upsert_runsheet_item', { id: item.id, delayedMin: mins });
      if (up.ok) out.push(`Marked "${item.title}" (${localTime(ctx, item.at)}) as running ${mins} min late.`);
    } else if (item) {
      out.push(`Affects "${item.title}" at ${localTime(ctx, item.at)}.`);
    }
  }
  const where = event ? ` at ${event.title}${event.venue ? ` (${event.venue.split(',')[0]})` : ''}` : '';
  const text =
    `Hi ${firstName(vendor.name)}, this is the events team${where}. ` +
    `We understand you're running${mins ? ` about ${mins} minutes` : ''} late — no worries, these things happen. ` +
    `Could you please share your exact ETA so we can adjust the run-sheet? Let us know if you need anything at the venue. Thank you!`;
  const wa = await r.call<{ approvalId: string }>('request_whatsapp', { vendorId: vendor.id, text, ...(event ? { eventId: event.id } : {}) });
  if (wa.ok) out.push(`Drafted a WhatsApp to **${vendor.name}** asking for their ETA — it's waiting for your approval.`);
  else out.push(`I couldn't draft the WhatsApp: ${wa.error}`);
  return out.join('\n\n');
}

function composeBody(name: string, body: string, connector?: string): string {
  if (connector === 'asking') return `Hi ${firstName(name)}, could you ${body.replace(/^(?:them|him|her)\s+(?:to\s+)?/i, '').replace(/[?.!]+$/, '')}? Thank you!`;
  if (connector === 'telling' || connector === 'that') return `Hi ${firstName(name)}, ${sentence(body.replace(/^(?:them|him|her)\s+(?:that\s+)?/i, '')).replace(/^./, (c) => c.toLowerCase())}`;
  if (connector === 'about' || connector === 're') return `Hi ${firstName(name)}, quick note regarding ${body.replace(/[.!?]+$/, '')} — could you get back to us when you can? Thank you!`;
  return sentence(body);
}

async function doWhatsApp(r: Runner, intent: Extract<Intent, { kind: 'whatsapp' }>): Promise<string> {
  const { ctx } = r.env;
  const isPhone = PHONE_RE.test(intent.to);
  const vendor = isPhone ? undefined : findVendor(ctx.store.list('vendors'), intent.to);
  if (!isPhone && !vendor) return `I couldn't find "${intent.to}" in your vendors. Share their WhatsApp number (e.g. +919876543210) or add them under Vendors.`;
  const name = vendor?.name ?? intent.to;
  const text = intent.body
    ? composeBody(name, intent.body, intent.connector)
    : `Hi ${firstName(name)}, hope you're well! Could you give us a quick call when you have a moment? Thank you!`;
  const res = await r.call('request_whatsapp', vendor ? { vendorId: vendor.id, text } : { to: intent.to, text });
  if (!res.ok) return `I couldn't draft that WhatsApp: ${res.error}`;
  return `Drafted a WhatsApp to **${name}** — review and approve it to send:\n\n> ${text}`;
}

async function doEmail(r: Runner, intent: Extract<Intent, { kind: 'email' }>): Promise<string> {
  const { ctx } = r.env;
  const isEmail = EMAIL_RE.test(intent.to);
  const vendor = isEmail ? undefined : findVendor(ctx.store.list('vendors'), intent.to);
  if (!isEmail && !vendor) return `I couldn't find "${intent.to}" in your vendors. Give me their email address and I'll draft it.`;
  const name = vendor?.name ?? intent.to;
  const topic = intent.body.replace(/[.!?]+$/, '');
  const subject = truncate(topic[0].toUpperCase() + topic.slice(1), 70);
  const c = intent.connector;
  const main =
    c === 'about' || c === 're' || c === 'regarding'
      ? `We wanted to touch base regarding ${topic}. Could you please share the details and confirm at your earliest convenience?`
      : c === 'asking'
        ? `Could you please ${topic.replace(/^(?:them|him|her)\s+(?:to\s+)?/i, '')}? Please let us know at your earliest convenience.`
        : `${sentence(intent.body)}\n\nCould you please get back to us at your earliest convenience?`;
  const body = `Hi ${isEmail ? 'there' : firstName(name)},\n\n${main}\n\nBest regards`;
  const res = await r.call('request_email', { to: vendor ? vendor.id : intent.to, subject, body });
  if (!res.ok) return `I couldn't draft that email: ${res.error}`;
  return `Drafted an email to **${name}** — "${subject}". It's waiting for your approval.`;
}

function sessionTitle(text: string): string {
  const m = /\b(simulation|sim|test(?:s)?|build|load test|dry\s*run)\b(?:\s+(?:of|for|on)\s+(.+))?/i.exec(text);
  const kind = (m?.[1] ?? 'Session').toLowerCase().replace(/^sim$/, 'simulation');
  const label = kind[0].toUpperCase() + kind.slice(1);
  const subject = m?.[2] ?? text.replace(/^(?:please\s+)?(?:run|start|kick\s*off|launch|spin\s*up|do|set\s*up|simulate|build|test)\s+(?:an?\s+|the\s+|new\s+)*(?:agent\s+)?(?:session\s*)?(?:to\s+)?/i, '');
  return truncate(subject.trim() ? `${label}: ${subject.trim().replace(/[.!?]+$/, '')}` : label, 70);
}

async function doSession(r: Runner, text: string): Promise<string> {
  const { ctx } = r.env;
  const title = sessionTitle(text);
  const ev = findEventMention(ctx.store.list('events'), text);
  const goal = ev
    ? `${text}\n\nContext: event "${ev.title}" for ${ev.client} at ${ev.venue ?? 'TBD'}, starts ${ev.startsAt}. Open issues: ${ev.issues.join('; ') || 'none'}.`
    : text;
  const res = await r.call('start_agent_session', { title, goal });
  if (!res.ok) return `I couldn't set that up: ${res.error}`;
  return `Proposed an agent session **${title}**. Approve it to start — it runs in the cloud and bills runtime + tokens. You'll see live progress on the session card.`;
}

const HELP = `I'm in demo mode (no Claude API key), so I understand a fixed set of requests:

- **Reminders** — "remind me to call the florist at 4pm", "remind me tomorrow 9am to send invoices", "remind me in 20 minutes to check the DJ"
- **Your day** — "what's on today?", "what's happening this week?"
- **Event status** — "what's blocked on the Zentrix offsite?"
- **WhatsApp** — "send whatsapp to Rose Florist: please confirm 200 marigold strings by 6pm"
- **Email** — "email Spice Route about the Jain menu for Saturday"
- **Late vendors** — "DJ Kabir is 20 minutes late for the sangeet"
- **Agent sessions** — "run a simulation of guest arrival for the launch"

Everything outward-facing becomes an approval first — nothing is sent until you approve it.`;

/** Stream `text` to the command word by word (exercises the UI streaming path). */
export async function streamWords(ctx: HubContext, commandId: ID, text: string, delayMs: number, signal?: AbortSignal): Promise<void> {
  const parts = text.match(/\S+\s*/g) ?? [];
  const lead = /^\s+/.exec(text)?.[0];
  if (lead) ctx.bus.commandDelta(commandId, lead);
  for (const p of parts) {
    if (signal?.aborted) return;
    ctx.bus.commandDelta(commandId, p);
    if (delayMs > 0) await sleep(delayMs, signal);
  }
}

export async function runMockCommand(ctx: HubContext, command: Command, signal: AbortSignal, opts: { delayMs: number }): Promise<void> {
  const id = command.id;
  const env: ToolEnv = { ctx, userId: command.userId, commandId: id, signal };
  ctx.bus.setCommandState(id, 'thinking');
  if (opts.delayMs > 0) await sleep(opts.delayMs * 4, signal);
  if (signal.aborted) return;

  let acting = false;
  const runner: Runner = {
    env,
    async call(name, input) {
      if (!acting) {
        acting = true;
        ctx.bus.setCommandState(id, 'acting');
      }
      const r = await executeTool(name, input, env);
      ctx.bus.commandStep(id, { kind: r.ok ? 'tool' : 'error', label: r.label, detail: r.detail ? truncate(r.detail, 300) : undefined });
      if (!r.ok) return { ok: false, error: r.content };
      return { ok: true, data: JSON.parse(r.content) };
    },
  };

  const intent = routeIntent(command.text);
  let answer: string;
  switch (intent.kind) {
    case 'reminder':
      answer = await doReminder(runner, intent.body);
      break;
    case 'overview':
      answer = await doOverview(runner, intent.scope);
      break;
    case 'event_status':
      answer = await doEventStatus(runner, intent.query);
      break;
    case 'vendor_late':
      answer = await doVendorLate(runner, intent);
      break;
    case 'whatsapp':
      answer = await doWhatsApp(runner, intent);
      break;
    case 'email':
      answer = await doEmail(runner, intent);
      break;
    case 'session':
      answer = await doSession(runner, intent.text);
      break;
    default:
      answer = HELP;
  }
  if (signal.aborted) return;
  await streamWords(ctx, id, answer, opts.delayMs, signal);
  if (signal.aborted) return;
  const pending = ctx.store.list('approvals', { commandId: id }).filter((a) => a.state === 'pending').length;
  ctx.bus.setCommandState(id, pending > 0 ? 'waiting_approval' : 'done');
}
