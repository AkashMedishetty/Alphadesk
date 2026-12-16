import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOrchestratorWith } from '../src/ai/index.ts';
import { greetingName, routeIntent } from '../src/ai/mock.ts';
import { commandOf, createFakeCtx, isTerminal, seed, waitFor, type FakeCtx } from './ai-fakes.ts';

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
});

function setup(integrations = {}) {
  const ctx = createFakeCtx({ integrations });
  const data = seed(ctx);
  const orch = createOrchestratorWith(ctx, { mockDelayMs: 0, sessionTickMs: 5 });
  disposers.push(() => orch.dispose());
  return { ctx, data, orch };
}

async function ask(ctx: FakeCtx, orch: ReturnType<typeof setup>['orch'], text: string) {
  const cmd = ctx.newCommand(text);
  orch.run(cmd);
  await waitFor(() => isTerminal(commandOf(ctx, cmd.id)));
  return commandOf(ctx, cmd.id);
}

describe('routeIntent', () => {
  it.each([
    ['remind me to call the florist at 4pm', 'reminder'],
    ['Remind me in 20 minutes to check the DJ', 'reminder'],
    ['set a reminder for tomorrow 9am to send invoices', 'reminder'],
    ["what's on today?", 'overview'],
    ["What's happening this week", 'overview'],
    ['agenda', 'overview'],
    ["what's blocked on the Zentrix offsite?", 'event_status'],
    ['what is pending for the sangeet', 'event_status'],
    ['send whatsapp to Rose Florist: confirm 200 strings', 'whatsapp'],
    ['draft a whatsapp to DJ Kabir saying bring the backup console', 'whatsapp'],
    ['whatsapp +919820011122: running 10 min late', 'whatsapp'],
    ['email Spice Route about the Jain menu', 'email'],
    ['draft an email to events@spiceroute.example: menu tasting on Friday', 'email'],
    ['run a simulation of guest arrival for the launch', 'session'],
    ['start session to build a seating chart tool', 'session'],
    ['kick off a load test for the RSVP page', 'session'],
    ['DJ Kabir is 20 minutes late for the sangeet', 'vendor_late'],
    ['BassLine is running late', 'vendor_late'],
    ['tell me a joke', 'help'],
  ])('%s → %s', (text, kind) => {
    expect(routeIntent(text).kind).toBe(kind);
  });

  it('captures vendor-late details', () => {
    expect(routeIntent('DJ Kabir is running late by 15 mins for the sangeet')).toEqual({
      kind: 'vendor_late',
      vendor: 'DJ Kabir',
      event: 'sangeet',
      minutes: 15,
    });
  });

  it('greets vendors sensibly', () => {
    expect(greetingName('DJ Kabir')).toBe('DJ Kabir');
    expect(greetingName('Frames by Anaya')).toBe('Anaya');
    expect(greetingName('Spice Route Caterers')).toBe('Spice Route Caterers team');
  });
});

describe('mock planner', () => {
  it('creates a reminder at the parsed time and streams the answer word by word', async () => {
    const { ctx, orch } = setup();
    const cmd = await ask(ctx, orch, 'remind me to call the florist at 4pm');
    expect(cmd.state).toBe('done');
    const reminders = ctx.store.list('reminders');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ text: 'Call the florist', dueAt: '2026-12-16T10:30:00.000Z', done: false, userId: 'U1' });
    expect(cmd.answer).toContain('today 4:00 pm');
    expect(ctx.deltas.filter((d) => d.commandId === cmd.id).length).toBeGreaterThan(5);
    expect(cmd.steps.some((s) => s.kind === 'tool' && s.label.startsWith('Reminder set for'))).toBe(true);
  });

  it('handles relative and weekday reminders with recurrence', async () => {
    const { ctx, orch } = setup();
    await ask(ctx, orch, 'remind me in 20 minutes to check on the DJ');
    await ask(ctx, orch, 'remind me every weekday at 9am to review approvals');
    const [a, b] = ctx.store.list('reminders');
    expect(a).toMatchObject({ text: 'Check on the DJ', dueAt: '2026-12-16T06:50:00.000Z' });
    expect(b).toMatchObject({ text: 'Review approvals', repeat: 'weekdays', dueAt: '2026-12-17T03:30:00.000Z' });
  });

  it('answers the overview from store data', async () => {
    const { ctx, orch } = setup();
    ctx.approvals.request({ kind: 'send_email', title: 'Email to Zentrix', summary: 's', payload: {} });
    const cmd = await ask(ctx, orch, "what's on today?");
    expect(cmd.state).toBe('done');
    expect(cmd.answer).toContain('Mehta–Kapoor Wedding · Sangeet');
    expect(cmd.answer).toContain('live now');
    expect(cmd.answer).toContain('DJ set + open dance floor');
    expect(cmd.answer).toContain('1 approval waiting');
    const week = await ask(ctx, orch, "what's happening this week");
    expect(week.answer).toContain('Zentrix Leadership Offsite');
  });

  it('lists what is blocked on an event', async () => {
    const { ctx, orch } = setup();
    const cmd = await ask(ctx, orch, "what's blocked on the Zentrix offsite?");
    expect(cmd.answer).toContain('Rooming list not received');
    expect(cmd.answer).toContain('AV quote awaiting approval');
    const none = await ask(ctx, orch, "what's blocked on the moon landing?");
    expect(none.answer).toContain("couldn't find an event");
  });

  it('drafts a WhatsApp as a pending approval and never sends it', async () => {
    const send = vi.fn(async () => ({ messageId: 'wamid.1' }));
    const { ctx, orch, data } = setup({ whatsapp: { enabled: true, send } });
    const cmd = await ask(ctx, orch, 'send whatsapp to Rose Florist: please confirm 200 marigold strings by 6pm');
    expect(cmd.state).toBe('waiting_approval');
    expect(cmd.approvalIds).toHaveLength(1);
    const a = ctx.store.get('approvals', cmd.approvalIds[0])!;
    expect(a).toMatchObject({ kind: 'send_whatsapp', state: 'pending', commandId: cmd.id });
    expect(a.payload).toMatchObject({ to: data.florist.phone, vendorId: data.florist.id });
    expect(a.editableText).toBe('Please confirm 200 marigold strings by 6pm.');
    expect(send).not.toHaveBeenCalled();
  });

  it('composes an "asking" WhatsApp', async () => {
    const { ctx, orch } = setup();
    const cmd = await ask(ctx, orch, 'whatsapp DJ Kabir asking him to bring the backup console');
    const a = ctx.store.get('approvals', cmd.approvalIds[0])!;
    expect(a.editableText).toBe('Hi DJ Kabir, could you bring the backup console? Thank you!');
  });

  it('drafts an email approval', async () => {
    const send = vi.fn();
    const { ctx, orch, data } = setup({ email: { enabled: true, send, search: vi.fn(async () => []) } });
    const cmd = await ask(ctx, orch, 'email Spice Route about the Jain menu for Saturday');
    expect(cmd.state).toBe('waiting_approval');
    const a = ctx.store.get('approvals', cmd.approvalIds[0])!;
    expect(a.kind).toBe('send_email');
    expect(a.payload).toMatchObject({ to: data.caterer.email, subject: 'The Jain menu for Saturday' });
    expect(send).not.toHaveBeenCalled();
  });

  it('vendor late → flags the event, delays the run-sheet item and drafts an ETA WhatsApp', async () => {
    const { ctx, orch, data } = setup();
    const cmd = await ask(ctx, orch, 'DJ Kabir is 20 minutes late for the sangeet');
    expect(cmd.state).toBe('waiting_approval');
    expect(ctx.store.get('events', data.sangeet.id)!.issues).toContain('DJ Kabir running late (~20 min)');
    expect(ctx.store.get('runsheet', data.djSet.id)!.delayedMin).toBe(20);
    const a = ctx.store.get('approvals', cmd.approvalIds[0])!;
    expect(a).toMatchObject({ kind: 'send_whatsapp', eventId: data.sangeet.id });
    expect(a.editableText).toMatch(/ETA/);
    expect(a.payload.to).toBe(data.dj.phone);
  });

  it('proposes an agent session (approval, not started)', async () => {
    const { ctx, orch } = setup();
    const cmd = await ask(ctx, orch, 'run a simulation of guest arrival for the sangeet');
    expect(cmd.state).toBe('waiting_approval');
    const a = ctx.store.get('approvals', cmd.approvalIds[0])!;
    expect(a.kind).toBe('agent_session');
    expect(a.payload.title).toBe('Simulation: guest arrival for the sangeet');
    expect(String(a.payload.goal)).toContain('Mehta–Kapoor Wedding · Sangeet');
    expect(ctx.store.list('sessions')).toHaveLength(0);
  });

  it('falls back to a help answer', async () => {
    const { ctx, orch } = setup();
    const cmd = await ask(ctx, orch, 'tell me a joke');
    expect(cmd.state).toBe('done');
    expect(cmd.answer).toContain('Reminders');
    expect(ctx.store.list('approvals')).toHaveLength(0);
  });

  it('cancel stops streaming and marks the command cancelled', async () => {
    const ctx = createFakeCtx();
    seed(ctx);
    const orch = createOrchestratorWith(ctx, { mockDelayMs: 20 });
    disposers.push(() => orch.dispose());
    const cmd = ctx.newCommand("what's on today?");
    orch.run(cmd);
    await waitFor(() => commandOf(ctx, cmd.id).answer.length > 0);
    orch.cancel(cmd.id);
    const after = commandOf(ctx, cmd.id);
    expect(after.state).toBe('error');
    expect(after.steps.at(-1)!.label).toBe('Cancelled');
    const len = after.answer.length;
    await new Promise((r) => setTimeout(r, 80));
    expect(commandOf(ctx, cmd.id).answer.length).toBe(len);
    expect(commandOf(ctx, cmd.id).state).toBe('error');
  });
});
