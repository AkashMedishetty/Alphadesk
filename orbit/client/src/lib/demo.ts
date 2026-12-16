/**
 * Demo mode (`?demo`): a self-contained fixture + in-browser fake hub so the whole UI can be
 * reviewed and screenshotted without a running hub. Lazily loaded — never in the initial bundle.
 */
import type {
  AgencyEvent,
  AgentSession,
  Approval,
  CollectionName,
  Collections,
  Command,
  Device,
  ID,
  InboxMessage,
  Notice,
  Reminder,
  RunSheetItem,
  SessionLogLine,
  Snapshot,
  User,
  Vendor,
} from '../../../shared/protocol.ts';

interface DemoHost {
  db: { [K in CollectionName]: Record<ID, Collections[K]> };
  put<C extends CollectionName>(c: C, item: Collections[C]): void;
  drop(c: CollectionName, id: ID): void;
  handle(msg: { t: 'command.delta'; id: ID; text: string }): void;
  emitSessionLine(line: SessionLogLine): void;
}

let seq = 0;
const id = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createDemo(host: DemoHost) {
  const now = Date.now();
  const q = 15 * 60000;
  const base = Math.floor(now / q) * q;
  const at = (min: number) => new Date(base + min * 60000).toISOString();
  const day = (d: number, h: number, m = 0) => {
    const x = new Date(now);
    x.setDate(x.getDate() + d);
    x.setHours(h, m, 0, 0);
    return x.toISOString();
  };
  const iso = new Date(now).toISOString();

  const user: User = { id: 'u1', name: 'Sam', role: 'owner', createdAt: day(-90, 9) };

  const vendors: Vendor[] = [
    { id: 'v1', name: 'Rose & Petal Florists', category: 'florist', phone: '+919820011223', email: 'meera@roseandpetal.example', rating: 5, updatedAt: iso },
    { id: 'v2', name: 'Spice Route Caterers', category: 'caterer', phone: '+919811122334', rating: 4, updatedAt: iso },
    { id: 'v3', name: 'Soundwave AV', category: 'sound', phone: '+919833344556', notes: 'Ask for Imran', rating: 4, updatedAt: iso },
    { id: 'v4', name: 'Lens Story Photography', category: 'photography', phone: '+919844455667', rating: 5, updatedAt: iso },
    { id: 'v5', name: 'Golden Tent Decor', category: 'decor', phone: '+919855566778', rating: 3, updatedAt: iso },
  ];

  const events: AgencyEvent[] = [
    {
      id: 'e1', title: 'Kapoor × Mehta Wedding — Sangeet', client: 'Mehta family', venue: 'Lakeview Palace, Udaipur',
      startsAt: at(-120), endsAt: at(330), status: 'live', budget: 4200000, currency: 'INR',
      vendorIds: ['v1', 'v2', 'v3', 'v4', 'v5'], issues: ['Generator truck delayed ~40 min'],
      notes: 'Bride prefers soft gold lighting. Jain menu for 30 guests.', updatedAt: iso,
    },
    {
      id: 'e2', title: 'Founders Circle Mixer', client: 'Founders Circle', venue: 'The Courtyard, Indiranagar',
      startsAt: day(1, 19), endsAt: day(1, 23), status: 'confirmed', budget: 380000, currency: 'INR',
      vendorIds: ['v2', 'v3'], issues: [], updatedAt: iso,
    },
    {
      id: 'e3', title: 'Northwind Motors Dealer Meet', client: 'Northwind Motors', venue: 'Grand Harbour Hotel, Bengaluru',
      startsAt: day(2, 9, 30), endsAt: day(2, 18), status: 'confirmed', budget: 2600000, currency: 'INR',
      vendorIds: ['v3', 'v4', 'v2'], issues: ['Revised AV quote awaiting client sign-off'], updatedAt: iso,
    },
    {
      id: 'e4', title: 'Arora 25th Anniversary', client: 'Mr. & Mrs. Arora', venue: 'Banyan Lawns, Pune',
      startsAt: day(5, 19), endsAt: day(5, 23, 30), status: 'planning', budget: 850000, currency: 'INR',
      vendorIds: ['v1', 'v5'], issues: ['Florist not confirmed', 'Final headcount due Friday'], updatedAt: iso,
    },
    {
      id: 'e5', title: 'Lumen Labs Offsite — Goa', client: 'Lumen Labs', venue: 'Palm Grove Resort, Goa',
      startsAt: day(21, 10), endsAt: day(23, 16), status: 'lead', budget: 1800000, currency: 'INR',
      vendorIds: [], issues: ['Proposal due next Tuesday'], updatedAt: iso,
    },
    {
      id: 'e6', title: 'Brightline Product Launch', client: 'Brightline', venue: 'Studio 9, Mumbai',
      startsAt: day(-6, 18), endsAt: day(-6, 22), status: 'done', budget: 1250000, currency: 'INR',
      vendorIds: ['v3', 'v4'], issues: [], updatedAt: iso,
    },
  ];

  const rs = (i: number, min: number, title: string, owner: string, done: boolean, vendorId?: ID, durationMin = 20): RunSheetItem => ({
    id: 'r' + i, eventId: 'e1', at: at(min), title, owner, done, vendorId, durationMin,
  });
  const runsheet: RunSheetItem[] = [
    rs(1, -150, 'Decor sign-off with bride’s family', 'Golden Tent Decor', true, 'v5', 30),
    rs(2, -75, 'Sound check & lighting cues', 'Soundwave AV', true, 'v3', 30),
    rs(3, -10, 'Guest arrival & welcome drinks', 'Hospitality team', false, undefined, 30),
    rs(4, 25, 'Family entry — Kapoor side', 'Riya (floor lead)', false, undefined, 15),
    rs(5, 45, 'Choreographed performances', 'Lens Story Photography', false, 'v4', 60),
    rs(6, 110, 'Dinner service opens', 'Spice Route Caterers', false, 'v2', 90),
    rs(7, 210, 'DJ set & open floor', 'Soundwave AV', false, 'v3', 90),
  ];

  const reminders: Reminder[] = [
    { id: 'm1', userId: 'u1', text: 'Call caterer about Jain menu count', dueAt: at(35), done: false, eventId: 'e1', createdAt: iso },
    { id: 'm2', userId: 'u1', text: 'Send invoice to Brightline', dueAt: day(-1, 17), done: false, createdAt: iso },
    { id: 'm3', userId: 'u1', text: 'Pick up lanyards for dealer meet', dueAt: day(1, 10), done: false, eventId: 'e3', createdAt: iso },
    { id: 'm4', userId: 'u1', text: 'Weekly team sync', dueAt: day(3, 11), repeat: 'weekly', done: false, createdAt: iso },
    { id: 'm5', userId: 'u1', text: 'Confirm shuttle buses for Sangeet', dueAt: at(-180), done: true, eventId: 'e1', createdAt: iso },
  ];

  const approvals: Approval[] = [
    {
      id: 'a1', kind: 'send_whatsapp', title: 'WhatsApp to Rose & Petal Florists',
      summary: 'Send a WhatsApp message to Meera (+91 98200 11223) about the Arora anniversary florals.',
      payload: { to: '+919820011223' },
      editableText: 'Hi Meera, confirming 40 marigold garlands + the stage backdrop for the Arora anniversary on Saturday. Could you share the final quote by 6 pm today? The advance goes out as soon as we have it. Thanks!',
      state: 'pending', requestedBy: 'agent', eventId: 'e4', createdAt: at(-8),
    },
    {
      id: 'a2', kind: 'agent_session', title: 'Start session: Seating plan for Dealer Meet',
      summary: 'Start a Claude agent session to build a seating plan for 420 dealers across 42 tables from the RSVP sheet. Estimated cost ≈ $1.20.',
      payload: { title: 'Seating plan — Dealer Meet' }, state: 'pending', requestedBy: 'agent', eventId: 'e3', createdAt: at(-22),
    },
    {
      id: 'a3', kind: 'run_on_device', title: 'Run on MacBook Pro',
      summary: 'Export the Sangeet run-sheet as PDF:  osascript export-runsheet.scpt "Sangeet"',
      payload: { deviceId: 'd1', command: 'osascript export-runsheet.scpt "Sangeet"' }, state: 'pending', requestedBy: 'agent', createdAt: at(-40),
    },
    {
      id: 'a4', kind: 'send_email', title: 'Email to Northwind Motors',
      summary: 'Reply to events@northwind.example — "Re: Dealer meet AV quote".',
      payload: { to: 'events@northwind.example', subject: 'Re: Dealer meet AV quote' },
      editableText: 'Hi Priya,\n\nAttached is the revised AV quote (₹3.1L, down from ₹3.6L) with the LED wall reduced to 16×9 ft. If this works, we will lock Soundwave AV today.\n\nBest,\nSam',
      state: 'pending', requestedBy: 'agent', eventId: 'e3', createdAt: at(-95),
    },
    {
      id: 'a5', kind: 'send_whatsapp', title: 'WhatsApp to Spice Route Caterers', summary: 'Jain menu count update.',
      payload: {}, editableText: 'Jain count is 30.', state: 'executed', requestedBy: 'agent', result: 'Sent', createdAt: at(-200), decidedAt: at(-195),
    },
  ];

  const msg = (i: number, over: Partial<InboxMessage> & Pick<InboxMessage, 'from' | 'body' | 'threadKey' | 'receivedAt'>): InboxMessage => ({
    id: 'i' + i, channel: 'whatsapp', direction: 'in', read: false, ...over,
  });
  const inbox: InboxMessage[] = [
    msg(1, { from: 'Imran · Soundwave AV', body: 'Bhai, the generator for tonight hasn’t reached the venue. Truck stuck near the toll, ETA 40 min. Backup on standby?', threadKey: '+919833344556', receivedAt: at(-6), triage: 'urgent', eventId: 'e1', vendorId: 'v3' }),
    msg(2, { from: 'Imran · Soundwave AV', body: 'Sound check done, all mics good 👍', threadKey: '+919833344556', receivedAt: at(-80), read: true, triage: 'fyi', eventId: 'e1', vendorId: 'v3' }),
    msg(3, { from: 'Meera · Rose & Petal', body: 'Hi! Can we get the advance for the Arora order today? Marigolds are in short supply this week.', threadKey: '+919820011223', receivedAt: at(-14), triage: 'needs-reply', vendorId: 'v1', eventId: 'e4', draftApprovalId: 'a1' }),
    msg(4, { channel: 'email', from: 'Priya Nair <events@northwind.example>', subject: 'Re: Dealer meet AV quote', body: 'Thanks Sam — the quote is a bit above what we planned. Can you see if the LED wall can be smaller? We need to sign off by Thursday.', threadKey: 'thr-northwind-av', receivedAt: at(-120), triage: 'needs-reply', eventId: 'e3', draftApprovalId: 'a4' }),
    msg(5, { channel: 'slack', from: 'Riya (#ops)', body: 'Shuttle schedule for the Sangeet is uploaded to the shared drive. 6 buses, 15 min loop.', threadKey: 'slack-ops', receivedAt: at(-50), triage: 'fyi' }),
    msg(6, { from: 'Mrs. Arora', body: 'Thank you so much for the moodboard! Loved the marigold arch idea 🌼', threadKey: '+919800000001', receivedAt: day(-1, 21), read: true, triage: 'fyi', eventId: 'e4' }),
    msg(7, { channel: 'email', direction: 'out', from: 'Sam', to: 'Priya Nair', subject: 'Dealer meet AV quote', body: 'Hi Priya, sharing the AV quote for the dealer meet.', threadKey: 'thr-northwind-av', receivedAt: day(-2, 11), read: true }),
    msg(8, { channel: 'email', from: 'Lumen Labs <ops@lumenlabs.example>', subject: 'Offsite in Goa — 120 people', body: 'Hi! We’re planning a 3-day offsite for ~120 people in late January. Could you send a proposal with 2 venue options?', threadKey: 'thr-lumen', receivedAt: day(-1, 15), triage: 'needs-reply', eventId: 'e5' }),
  ];

  const commands: Command[] = [
    {
      id: 'c1', userId: 'u1', text: 'What’s blocked on the Arora anniversary?', state: 'done',
      steps: [
        { at: at(-30), kind: 'thought', label: 'Looking at the Arora anniversary' },
        { at: at(-30), kind: 'tool', label: 'Read event, vendors and inbox' },
        { at: at(-29), kind: 'tool', label: 'Drafted WhatsApp to Rose & Petal' },
        { at: at(-29), kind: 'result', label: '1 approval waiting for you' },
      ],
      answer: 'Two things are blocking the **Arora 25th Anniversary** (Sat):\n\n1. **Florist not confirmed** — Meera asked for the advance today; marigolds are scarce. I drafted a WhatsApp asking for the final quote.\n2. **Final headcount** is due Friday — no RSVP update since Monday.\n\nApprove the WhatsApp below and I’ll remind you about the headcount on Thursday.',
      approvalIds: ['a1'], createdAt: at(-30), finishedAt: at(-29),
    },
    {
      id: 'c2', userId: 'u1', text: 'Remind me to call the caterer about the Jain menu', state: 'done',
      steps: [{ at: at(-60), kind: 'tool', label: 'Created reminder' }],
      answer: 'Done — I’ll remind you **35 minutes before guests sit for dinner**.', approvalIds: [], createdAt: at(-60), finishedAt: at(-60),
    },
  ];

  const sessions: AgentSession[] = [
    {
      id: 's1', title: 'Simulate guest flow — Dealer Meet', goal: 'Model arrivals for 420 dealers across 3 gates and find the queue bottleneck.',
      source: 'orbit', state: 'running', recent: ['Modelling 420 guests across 3 entry gates', 'Gate B queue peaks at 14 min around 9:10 am', 'Trying staggered arrival windows…'],
      costUsd: 0.84, createdAt: at(-35), updatedAt: at(-1),
    },
    {
      id: 's2', title: 'Build RSVP microsite', goal: 'Next.js RSVP page for the Founders Circle Mixer with WhatsApp confirmations.',
      source: 'claude-code', state: 'waiting', url: 'https://claude.ai/code', recent: ['Deployed preview build', 'Waiting for your review of the form copy'],
      costUsd: 2.1, createdAt: at(-240), updatedAt: at(-18),
    },
    {
      id: 's3', title: 'Venue research — Goa offsite', goal: 'Shortlist 5 resorts in North Goa for 120 people in late January, with rates.',
      source: 'orbit', state: 'done', recent: ['Shortlisted 5 venues', 'Saved comparison table to Drive'], costUsd: 0.37, createdAt: day(-1, 14), updatedAt: day(-1, 15),
    },
  ];

  const devices: Device[] = [
    { id: 'd1', userId: 'u1', name: 'MacBook Pro', kind: 'helper', platform: 'macos', online: true, lastSeenAt: iso, capabilities: ['clipboard', 'notify', 'open_url', 'remote-desktop', 'run'], status: { battery: '82%', app: 'Keynote', cpu: '12%' } },
    { id: 'd2', userId: 'u1', name: 'Lenovo Tab', kind: 'tablet', platform: 'android', online: true, lastSeenAt: iso, capabilities: [] },
    { id: 'd3', userId: 'u1', name: 'iPhone', kind: 'phone', platform: 'ios', online: true, lastSeenAt: at(-3), capabilities: [] },
    { id: 'd4', userId: 'u1', name: 'Studio PC', kind: 'helper', platform: 'windows', online: false, lastSeenAt: day(-1, 20), capabilities: ['clipboard', 'notify', 'open_url', 'remote-desktop', 'run'], status: { battery: 'AC' } },
  ];

  const notices: Notice[] = [
    { id: 'n1', level: 'urgent', title: 'Generator truck delayed', body: 'Soundwave AV: ETA 40 min', href: '/inbox/+919833344556', createdAt: at(-6), read: false },
    { id: 'n2', level: 'info', title: 'Seating plan session needs approval', href: '/approvals/a2', createdAt: at(-22), read: false },
  ];

  const snapshot: Snapshot = { events, vendors, runsheet, reminders, inbox, approvals, commands, sessions, devices, notices };

  // ───────────── fake hub ─────────────

  const stream = async (cmdId: ID, text: string) => {
    const words = text.split(/(?<=\s)/);
    for (let i = 0; i < words.length; i += 3) {
      await sleep(28);
      host.handle({ t: 'command.delta', id: cmdId, text: words.slice(i, i + 3).join('') });
    }
  };

  const patchCmd = (cid: ID, patch: Partial<Command>) => {
    const cur = host.db.commands[cid];
    if (cur) host.put('commands', { ...cur, ...patch });
  };
  const step = (cid: ID, kind: Command['steps'][number]['kind'], label: string) => {
    const cur = host.db.commands[cid];
    if (cur) host.put('commands', { ...cur, steps: [...cur.steps, { at: new Date().toISOString(), kind, label }] });
  };

  // Tiny demo-only time parser: "in 20 min", "in 2 hours", "at 4pm", "at 16:30", "tomorrow at 9am".
  const WHEN_RE = /\s*\b(?:(?:tomorrow\s+)?at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?(?:\s+tomorrow)?|in\s+\d+\s*(?:min(?:ute)?s?|h(?:ou)?rs?|hours?)|tomorrow)\b/i;
  function parseWhen(text: string): { at: Date; label: string } {
    const now = new Date();
    const t = text.toLowerCase();
    const rel = t.match(/\bin\s+(\d+)\s*(min(?:ute)?s?|h(?:ou)?rs?|hours?)\b/);
    if (rel) {
      const n = Number(rel[1]); const mins = /^h/.test(rel[2]) ? n * 60 : n;
      return { at: new Date(now.getTime() + mins * 60_000), label: `in ${n} ${/^h/.test(rel[2]) ? (n === 1 ? 'hour' : 'hours') : (n === 1 ? 'minute' : 'minutes')}` };
    }
    const abs = t.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
    const tomorrow = /\btomorrow\b/.test(t);
    if (abs) {
      let h = Number(abs[1]); const m = Number(abs[2] ?? 0);
      if (abs[3] === 'pm' && h < 12) h += 12;
      if (abs[3] === 'am' && h === 12) h = 0;
      const at = new Date(now); at.setHours(h, m, 0, 0);
      if (tomorrow || at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
      const day = at.getDate() === now.getDate() ? 'today' : 'tomorrow';
      return { at, label: `${day} at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` };
    }
    if (tomorrow) { const at = new Date(now); at.setDate(at.getDate() + 1); at.setHours(9, 0, 0, 0); return { at, label: 'tomorrow at 9:00 AM' }; }
    return { at: new Date(now.getTime() + 3600_000), label: 'in an hour' };
  }

  async function runCommand(cmd: Command) {
    const t = cmd.text.toLowerCase();
    await sleep(250);
    patchCmd(cmd.id, { state: 'thinking' });
    step(cmd.id, 'thought', 'Understanding the request');
    await sleep(400);
    let answer: string;
    const approvalIds: ID[] = [];
    if (/remind/.test(t)) {
      step(cmd.id, 'tool', 'Created reminder');
      const when = parseWhen(cmd.text);
      const text = cmd.text.replace(/^remind me (to )?/i, '').replace(WHEN_RE, '').replace(/\s+/g, ' ').trim().replace(/^to\s+/i, '');
      const r: Reminder = { id: id('m'), userId: 'u1', text, dueAt: when.at.toISOString(), done: false, createdAt: new Date().toISOString() };
      host.put('reminders', { ...r, text: r.text.charAt(0).toUpperCase() + r.text.slice(1) });
      answer = `Done — I’ll remind you **${when.label}**: “${r.text}”.`;
    } else if (/whatsapp|message|draft|late/.test(t)) {
      patchCmd(cmd.id, { state: 'acting' });
      step(cmd.id, 'tool', 'Looked up vendor contact');
      await sleep(350);
      const a: Approval = {
        id: id('a'), kind: 'send_whatsapp', title: 'WhatsApp to Soundwave AV',
        summary: 'Send a WhatsApp message to Imran (+91 98333 44556).', payload: { to: '+919833344556' },
        editableText: 'Hi Imran, guests are arriving now — please share a live location for the generator truck and switch to the backup unit if it isn’t on site in 15 minutes. Thanks!',
        state: 'pending', requestedBy: 'agent', commandId: cmd.id, eventId: 'e1', createdAt: new Date().toISOString(),
      };
      host.put('approvals', a);
      approvalIds.push(a.id);
      step(cmd.id, 'result', 'Drafted WhatsApp — needs your approval');
      answer = 'I drafted a WhatsApp to **Imran at Soundwave AV** asking for a live location and a switch to the backup generator if the truck isn’t on site in 15 minutes.\n\nReview and approve it below — nothing is sent until you do.';
    } else if (/simulat|test|build/.test(t)) {
      patchCmd(cmd.id, { state: 'acting' });
      const s = startSession(cmd.text.replace(/^(run )?(a )?/i, ''), cmd.text);
      step(cmd.id, 'tool', 'Started agent session');
      answer = `Started a session: **${s.title}**. It runs in the background — follow it in [Sessions](/sessions/${s.id}).`;
      patchCmd(cmd.id, { sessionId: s.id });
    } else if (/block|issue|stuck/.test(t)) {
      step(cmd.id, 'tool', 'Checked open issues across events');
      const lines = Object.values(host.db.events)
        .filter((e) => e.issues.length && e.status !== 'done')
        .map((e) => `- **${e.title}** — ${e.issues.join('; ')}`);
      answer = lines.length ? `Here’s what’s blocked right now:\n\n${lines.join('\n')}` : 'Nothing is blocked. 🎉';
    } else {
      step(cmd.id, 'tool', 'Read today’s schedule');
      answer = 'Here’s your day at a glance:\n\n- The **Sangeet** is live — guests are arriving; family entry is next.\n- **3 approvals** are waiting, including a WhatsApp to the florist.\n- The guest-flow simulation for the dealer meet is still running.\n\n_Demo mode: connect a hub with an API key for real answers._';
    }
    patchCmd(cmd.id, { approvalIds, state: approvalIds.length ? 'waiting_approval' : 'acting' });
    await stream(cmd.id, answer);
    patchCmd(cmd.id, { state: approvalIds.length ? 'waiting_approval' : 'done', finishedAt: new Date().toISOString() });
    if (!approvalIds.length) step(cmd.id, 'result', 'Done');
  }

  const sessionTimers = new Map<ID, ReturnType<typeof setInterval>>();
  const SIM_LINES = [
    'Reading inputs and constraints',
    'Building the model',
    'Running 200 randomized trials',
    'Bottleneck found: single check-in desk at peak',
    'Testing two check-in desks + staggered arrivals',
    'Median wait drops from 14 min to 4 min',
    'Writing summary',
  ];
  function startSession(title: string, goal: string): AgentSession {
    const s: AgentSession = {
      id: id('s'), title: title.charAt(0).toUpperCase() + title.slice(1), goal, source: 'orbit', state: 'starting', recent: [],
      costUsd: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    host.put('sessions', s);
    let i = 0;
    const timer = setInterval(() => {
      const cur = host.db.sessions[s.id];
      if (!cur || cur.state === 'stopped') return clearInterval(timer);
      const text = SIM_LINES[i++];
      if (!text) {
        clearInterval(timer);
        host.put('sessions', { ...cur, state: 'done', updatedAt: new Date().toISOString() });
        host.emitSessionLine({ sessionId: s.id, at: new Date().toISOString(), kind: 'status', text: 'Session finished' });
        return;
      }
      host.put('sessions', { ...cur, state: 'running', recent: [...cur.recent, text].slice(-3), costUsd: +((cur.costUsd ?? 0) + 0.06).toFixed(2), updatedAt: new Date().toISOString() });
      host.emitSessionLine({ sessionId: s.id, at: new Date().toISOString(), kind: i % 3 === 0 ? 'tool' : 'text', text });
    }, 1600);
    sessionTimers.set(s.id, timer);
    return s;
  }

  function logFor(sid: ID): SessionLogLine[] {
    const s = host.db.sessions[sid];
    if (!s) return [];
    const t0 = Date.parse(s.createdAt);
    const lines: SessionLogLine[] = [
      { sessionId: sid, at: new Date(t0).toISOString(), kind: 'status', text: 'Session started' },
      { sessionId: sid, at: new Date(t0 + 4000).toISOString(), kind: 'user', text: s.goal },
      { sessionId: sid, at: new Date(t0 + 9000).toISOString(), kind: 'tool', text: 'read_file rsvp_export.csv (420 rows)' },
      { sessionId: sid, at: new Date(t0 + 15000).toISOString(), kind: 'tool_result', text: '420 guests · 3 gates · arrivals 8:30–9:45' },
    ];
    s.recent.forEach((text, i) => lines.push({ sessionId: sid, at: new Date(t0 + 30000 * (i + 1)).toISOString(), kind: 'text', text }));
    return lines;
  }

  async function api(method: string, path: string, body?: unknown): Promise<unknown> {
    await sleep(120);
    const b = (body ?? {}) as Record<string, unknown>;
    const parts = path.split('?')[0].split('/').filter(Boolean);
    const nowIso = new Date().toISOString();
    if (method === 'POST' && path === '/command') {
      const cmd: Command = { id: id('c'), userId: 'u1', text: String(b.text ?? ''), state: 'queued', steps: [], answer: '', approvalIds: [], createdAt: nowIso };
      host.put('commands', cmd);
      void runCommand(cmd);
      return cmd;
    }
    if (parts[0] === 'approvals' && parts[2] === 'decide') {
      const a = host.db.approvals[parts[1]];
      if (!a) throw new Error('Not found');
      const approve = b.decision === 'approve';
      const next: Approval = {
        ...a, state: approve ? 'executed' : 'rejected', decidedAt: nowIso, decidedBy: 'u1',
        editableText: typeof b.editedText === 'string' ? b.editedText : a.editableText,
        result: approve ? (a.kind === 'send_whatsapp' || a.kind === 'send_email' ? 'Recorded (demo — not sent)' : 'Done (demo)') : undefined,
      };
      host.put('approvals', next);
      for (const c of Object.values(host.db.commands)) {
        if (c.approvalIds.includes(a.id) && c.state === 'waiting_approval') host.put('commands', { ...c, state: 'done' });
      }
      if (approve && a.kind === 'agent_session') startSession(String(a.payload.title ?? 'Agent session'), a.summary);
      return next;
    }
    if (parts[0] === 'sessions') {
      if (method === 'POST' && parts.length === 1) return startSession(String(b.title ?? 'Session'), String(b.goal ?? ''));
      const s = host.db.sessions[parts[1]];
      if (!s) throw new Error('Session not found');
      if (parts[2] === 'log') return logFor(s.id);
      if (parts[2] === 'message') {
        host.emitSessionLine({ sessionId: s.id, at: nowIso, kind: 'user', text: String(b.text ?? '') });
        setTimeout(() => host.emitSessionLine({ sessionId: s.id, at: new Date().toISOString(), kind: 'text', text: 'Got it — adjusting the plan.' }), 900);
        return { ok: true };
      }
      if (parts[2] === 'stop') {
        clearInterval(sessionTimers.get(s.id));
        const next = { ...s, state: 'stopped' as const, updatedAt: nowIso };
        host.put('sessions', next);
        return next;
      }
    }
    if (parts[0] === 'devices' && parts[2] === 'action') {
      const d = host.db.devices[parts[1]];
      if (!d) throw new Error('Device not found');
      if (!d.online) throw new Error(`${d.name} is offline`);
      if (b.action === 'run') {
        const a: Approval = {
          id: id('a'), kind: 'run_on_device', title: `Run on ${d.name}`, summary: String((b.args as { command?: string })?.command ?? ''),
          payload: { deviceId: d.id, ...(b.args as object) }, state: 'pending', requestedBy: 'user', createdAt: nowIso,
        };
        host.put('approvals', a);
        return a;
      }
      return { requestId: id('q') };
    }
    if (path === '/push/vapid') throw new Error('Push is not available in demo mode');
    if (path === '/me') return { user, device: devices[1] };
    if (path === '/snapshot') return snapshot;
    const c = parts[0] as CollectionName;
    if (c in host.db) {
      if (method === 'POST' && parts.length === 1) {
        const item = { ...b, id: id(c.slice(0, 1)), createdAt: nowIso, updatedAt: nowIso } as unknown as Collections[typeof c];
        host.put(c, item);
        return item;
      }
      const cur = host.db[c][parts[1]];
      if (!cur) throw new Error('Not found');
      if (method === 'PATCH') {
        const next = { ...cur, ...b } as Collections[typeof c];
        host.put(c, next);
        return next;
      }
      if (method === 'DELETE') {
        host.drop(c, parts[1]);
        return { ok: true };
      }
      return cur;
    }
    throw new Error(`Demo hub: ${method} ${path} not supported`);
  }

  return {
    snapshot,
    api,
    me: { user, device: devices[1] },
    hello: { userId: 'u1', deviceId: 'd2', version: 'demo', mockAI: true, serverTime: iso },
  };
}
