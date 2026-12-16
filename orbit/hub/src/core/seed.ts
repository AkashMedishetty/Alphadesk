import type { DatabaseSync } from 'node:sqlite';
import type { AgencyEvent, ID, Vendor } from '../../../shared/protocol.ts';
import type { HubContext } from '../context.ts';
import { zonedParts, zonedTime } from '../util/time.ts';

export const PENDING_OWNER = 'pending-owner';

const MIN = 60_000;

/**
 * Inserts realistic events-agency demo data. Times are relative to ctx.now() so the demo
 * always has a live event today, upcoming work and a run-sheet heads-up within minutes.
 * Returns false (and does nothing) when events already exist, unless `force`.
 */
export function seedDemo(ctx: HubContext, opts: { db?: DatabaseSync; force?: boolean } = {}): boolean {
  const { store, bus, approvals, config } = ctx;
  if (!opts.force && store.list('events').length > 0) return false;

  const now = ctx.now();
  const tz = config.timezone;
  const today = zonedParts(now, tz);
  const local = (dayOffset: number, h: number, m = 0) =>
    zonedTime(today.year, today.month, today.day + dayOffset, h, m, tz).toISOString();
  const rel = (minutes: number) => {
    const t = now.getTime() + minutes * MIN;
    return new Date(Math.round(t / (5 * MIN)) * 5 * MIN).toISOString();
  };
  const ownerRow = opts.db?.prepare("SELECT id FROM users WHERE role = 'owner' ORDER BY created_at LIMIT 1").get() as
    | { id: string }
    | undefined;
  const userId: ID = ownerRow?.id ?? PENDING_OWNER;

  // ── vendors
  const v = (x: Omit<Vendor, 'id' | 'updatedAt'>) => store.put('vendors', { ...x, updatedAt: now.toISOString() });
  const florist = v({ name: 'Rose & Petal Florists', category: 'florist', phone: '+919820011122', email: 'orders@roseandpetal.example', rating: 5, notes: 'Best for marigold + rajnigandha mandaps. Needs 24h notice for >300 strings.' });
  const caterer = v({ name: 'Spice Route Caterers', category: 'caterer', phone: '+919820033344', email: 'events@spiceroute.example', rating: 4.5, notes: 'Live counters; Jain menu on request.' });
  const sound = v({ name: 'BassLine Sound & Light', category: 'sound', phone: '+919820055566', email: 'crew@bassline.example', rating: 4 });
  const decor = v({ name: 'Gulmohar Decor Studio', category: 'decor', phone: '+919820077788', email: 'studio@gulmohar.example', rating: 4.5 });
  const photo = v({ name: 'Frames by Anaya', category: 'photography', phone: '+919820099900', email: 'hello@framesbyanaya.example', rating: 5 });
  const dj = v({ name: 'DJ Kabir', category: 'dj', phone: '+919833012345', rating: 4.5, notes: 'Bollywood + house. Bring backup console for outdoor gigs.' });
  const transport = v({ name: 'Royal Rides Transport', category: 'transport', phone: '+919833045678', email: 'dispatch@royalrides.example', rating: 4 });
  const mehendi = v({ name: 'Mehendi by Shruti', category: 'mehendi', phone: '+919833078901', rating: 5 });
  const led = v({ name: 'StageCraft LED & AV', category: 'av', phone: '+912240011223', email: 'bookings@stagecraft.example', rating: 4 });
  v({ name: 'Saffron Tent House', category: 'tents', phone: '+919414022334', email: 'saffrontent@example.com', rating: 3.5, notes: 'Jaipur based. Good rates for outdoor setups.' });

  // ── events
  const e = (x: Omit<AgencyEvent, 'id' | 'updatedAt'>) => store.put('events', { ...x, updatedAt: now.toISOString() });
  const sangeet = e({
    title: 'Mehta–Kapoor Wedding · Sangeet',
    client: 'Mehta & Kapoor families',
    venue: 'The Oberoi Udaivilas, Udaipur — Lakeside lawn',
    startsAt: rel(-180),
    endsAt: rel(300),
    status: 'live',
    budget: 4_500_000,
    currency: 'INR',
    notes: '320 guests. Family performances 8 slots. Outdoor — wind check at 5pm.',
    vendorIds: [caterer.id, sound.id, decor.id, dj.id, photo.id, transport.id],
    issues: ['DJ console arriving late — backup on standby'],
  });
  const pheras = e({
    title: 'Mehta–Kapoor Wedding · Pheras',
    client: 'Mehta & Kapoor families',
    venue: 'The Oberoi Udaivilas, Udaipur — Courtyard',
    startsAt: local(1, 10, 30),
    endsAt: local(1, 14, 0),
    status: 'confirmed',
    budget: 2_800_000,
    currency: 'INR',
    vendorIds: [florist.id, decor.id, photo.id, mehendi.id],
    issues: ['Mandap florals: final marigold count pending'],
  });
  const offsite = e({
    title: 'Zentrix Leadership Offsite',
    client: 'Zentrix Technologies',
    venue: 'Fairmont Jaipur',
    startsAt: local(6, 9, 0),
    endsAt: local(8, 16, 0),
    status: 'planning',
    budget: 1_800_000,
    currency: 'INR',
    notes: '42 leaders, 2 nights. Day 2 outdoor team challenge at Amer.',
    vendorIds: [transport.id, sound.id],
    issues: ['Rooming list not received', 'AV quote awaiting approval'],
  });
  const launch = e({
    title: 'Lumen X1 Product Launch',
    client: 'Lumen Mobility',
    venue: 'Jio World Convention Centre, Mumbai',
    startsAt: local(12, 18, 0),
    endsAt: local(12, 22, 0),
    status: 'confirmed',
    budget: 6_500_000,
    currency: 'INR',
    notes: '600 guests + press. Reveal moment at 19:30 with LED wall + pyro-free confetti.',
    vendorIds: [led.id, sound.id, caterer.id, photo.id],
    issues: ['Stage LED wall booking unconfirmed'],
  });
  e({
    title: 'Iyer–Fernandes Reception',
    client: 'Priya Iyer & Daniel Fernandes',
    venue: 'ITC Gardenia, Bengaluru',
    startsAt: local(19, 19, 0),
    status: 'lead',
    budget: 1_500_000,
    currency: 'INR',
    notes: 'Enquiry via Instagram. Wants a sit-down dinner for 180, coastal menu.',
    vendorIds: [],
    issues: ['Send proposal + mood board'],
  });

  // ── run-sheet for the live sangeet (relative to now so the demo is always mid-event)
  const rs = (minutes: number, title: string, extra: Partial<{ owner: string; vendorId: ID; done: boolean; durationMin: number; delayedMin: number }> = {}) =>
    store.put('runsheet', { eventId: sangeet.id, at: rel(minutes), title, done: false, ...extra });
  rs(-180, 'Venue handover & decor walkthrough', { owner: 'Gulmohar Decor Studio', vendorId: decor.id, done: true, durationMin: 45 });
  rs(-120, 'Sound check + wind check', { owner: 'BassLine Sound & Light', vendorId: sound.id, done: true, durationMin: 30 });
  rs(-60, 'Guest arrival & welcome drinks', { owner: 'Spice Route Caterers', vendorId: caterer.id, done: true, durationMin: 45 });
  rs(-20, 'Family performances (8 slots)', { owner: 'Anchor: Ritika', durationMin: 60, delayedMin: 10 });
  rs(8, 'DJ set + open dance floor', { owner: 'DJ Kabir', vendorId: dj.id, durationMin: 90 });
  rs(60, 'Dinner service opens', { owner: 'Spice Route Caterers', vendorId: caterer.id, durationMin: 120 });
  rs(150, 'Late-night snacks & guest shuttles', { owner: 'Royal Rides Transport', vendorId: transport.id, durationMin: 60 });

  // ── reminders
  const r = (text: string, dueAt: string, extra: Partial<{ repeat: 'daily' | 'weekdays' | 'weekly' | 'monthly'; eventId: ID }> = {}) =>
    store.put('reminders', { userId, text, dueAt, done: false, createdAt: now.toISOString(), ...extra });
  r('Call Rose & Petal about mandap florals', rel(45), { eventId: pheras.id });
  r('Chase Zentrix for the rooming list', local(1, 10, 0), { eventId: offsite.id });
  r('Daily ops stand-up with the team', local(1, 9, 30), { repeat: 'weekdays' });
  r('Vendor payments review', local(3, 17, 0), { repeat: 'weekly' });

  // ── approvals (agent-prepared drafts)
  const waText =
    'Hi Rose & Petal team! For tomorrow’s pheras please go with 500 marigold strings and 120 rajnigandha. Setup by 8:30am at the courtyard. Thank you!';
  const waApproval = approvals.request({
    kind: 'send_whatsapp',
    title: 'WhatsApp to Rose & Petal Florists',
    summary: `To ${florist.phone}: ${waText}`,
    payload: { to: florist.phone, text: waText, vendorId: florist.id },
    editableText: waText,
    eventId: pheras.id,
    requestedBy: 'agent',
  });
  const mailBody =
    'Hi Neha,\n\nThanks for the update. Could you share the final rooming list and dietary preferences by Thursday? We need them to lock the Fairmont allocation and the day-2 menu.\n\nWarm regards,\nOrbit Events';
  const mailApproval = approvals.request({
    kind: 'send_email',
    title: 'Email to Neha (Zentrix HR)',
    summary: `To neha.k@zentrix.example — "Re: Rooming list + dietary preferences"`,
    payload: { to: 'neha.k@zentrix.example', subject: 'Re: Rooming list + dietary preferences', body: mailBody },
    editableText: mailBody,
    eventId: offsite.id,
    requestedBy: 'agent',
  });

  // ── inbox
  const msg = (x: Parameters<typeof store.put<'inbox'>>[1]) => store.put('inbox', x);
  msg({
    channel: 'whatsapp', direction: 'in', from: florist.phone!, body: 'Hi! For tomorrow’s pheras mandap, 400 or 500 marigold strings? Need to confirm by 6pm today to source.',
    threadKey: florist.phone!, eventId: pheras.id, vendorId: florist.id, read: false, triage: 'urgent', draftApprovalId: waApproval.id, receivedAt: rel(-35),
  });
  msg({
    channel: 'whatsapp', direction: 'in', from: dj.phone!, body: 'Console stuck in traffic near Fatehpura, ETA 25 min. Backup console is already at the venue.',
    threadKey: dj.phone!, eventId: sangeet.id, vendorId: dj.id, read: false, triage: 'urgent', receivedAt: rel(-12),
  });
  msg({
    channel: 'email', direction: 'in', from: 'neha.k@zentrix.example', subject: 'Rooming list + dietary preferences',
    body: 'Hi team, we are still collecting room-sharing preferences. A few leaders need Jain meals. Will send by end of week.',
    threadKey: 'zentrix-rooming', eventId: offsite.id, read: false, triage: 'needs-reply', draftApprovalId: mailApproval.id, receivedAt: rel(-240),
  });
  msg({
    channel: 'email', direction: 'in', from: 'marketing@lumen.example', subject: 'Launch run of show v3',
    body: 'Attached v3 of the run of show. Main change: reveal moved to 19:30, CEO speech trimmed to 8 minutes.',
    threadKey: 'lumen-ros', eventId: launch.id, read: false, triage: 'fyi', receivedAt: rel(-600),
  });
  msg({
    channel: 'whatsapp', direction: 'in', from: caterer.phone!, body: 'Final headcount for sangeet dinner? We have 320 confirmed, can stretch to 340.',
    threadKey: caterer.phone!, eventId: sangeet.id, vendorId: caterer.id, read: true, triage: 'needs-reply', receivedAt: rel(-300),
  });
  msg({
    channel: 'email', direction: 'in', from: 'priya.iyer@example.com', subject: 'Reception enquiry',
    body: 'Hello! We loved your Udaipur work. Are you available for a reception in Bengaluru around early January? ~180 guests.',
    threadKey: 'iyer-enquiry', read: false, triage: 'needs-reply', receivedAt: rel(-1440),
  });

  // ── devices (helpers + phone, offline until they connect)
  store.put('devices', {
    userId, name: 'MacBook Pro', kind: 'helper', platform: 'macos', online: false, lastSeenAt: rel(-25),
    capabilities: ['clipboard', 'notify', 'open_url', 'run', 'remote-desktop'], status: { battery: 82, charging: false, activeApp: 'Keynote' },
  });
  store.put('devices', {
    userId, name: 'Studio PC', kind: 'helper', platform: 'windows', online: false, lastSeenAt: rel(-180),
    capabilities: ['clipboard', 'notify', 'open_url', 'run'], status: { cpu: 12 },
  });
  store.put('devices', { userId, name: 'iPhone', kind: 'phone', platform: 'ios', online: false, lastSeenAt: rel(-5), capabilities: [] });

  // ── agent sessions with recent progress
  const s1 = store.put('sessions', {
    title: 'Seating chart for the pheras',
    goal: 'Build a seating chart for 180 guests from the RSVP sheet, keeping the elder relatives near the mandap and families together.',
    source: 'orbit', state: 'running', recent: [], costUsd: 0.42, createdAt: rel(-50), updatedAt: rel(-2),
  });
  const s2 = store.put('sessions', {
    title: 'Simulate launch-day guest flow',
    goal: 'Simulate 600 guests arriving between 17:30 and 18:45 at Jio World with 4 check-in desks; find the queue bottleneck.',
    source: 'claude-code', state: 'waiting', url: 'https://claude.ai/code', recent: [], costUsd: 1.18, createdAt: rel(-200), updatedAt: rel(-30),
  });
  const log = (sessionId: ID, minutes: number, kind: 'status' | 'text' | 'tool' | 'tool_result', text: string) =>
    bus.sessionLog({ sessionId, kind, text, at: rel(minutes) });
  log(s1.id, -50, 'status', 'Session started');
  log(s1.id, -48, 'tool', 'Read RSVP sheet (182 rows)');
  log(s1.id, -30, 'text', 'Grouped guests into 23 family clusters; 14 elders flagged for front rows.');
  log(s1.id, -10, 'tool', 'Generating table plan (18 rounds of 10)');
  log(s1.id, -2, 'text', 'Draft ready for tables 1–12; balancing the Kapoor side next.');
  log(s2.id, -200, 'status', 'Session started');
  log(s2.id, -160, 'tool', 'Built queue model: 4 desks, 45s mean service time');
  log(s2.id, -90, 'tool_result', 'Peak queue 74 people at 18:10 (wait ≈ 14 min)');
  log(s2.id, -30, 'text', 'Adding a 5th desk drops the peak wait to 6 min. Want me to test QR self check-in too?');

  // ── a finished command + a couple of notices
  store.put('commands', {
    userId,
    text: 'What is left for tomorrow’s pheras?',
    state: 'done',
    steps: [
      { at: rel(-90), kind: 'tool', label: 'Checked event + vendors' },
      { at: rel(-90), kind: 'tool', label: 'Checked inbox' },
    ],
    answer:
      '**Pheras tomorrow 10:30** — 2 open items:\n1. Marigold count for Rose & Petal (they need it by 6pm) — I drafted a WhatsApp for approval.\n2. Mehendi artist arrival time not confirmed.',
    approvalIds: [waApproval.id],
    createdAt: rel(-91),
    finishedAt: rel(-90),
  });
  store.put('notices', { level: 'success', title: 'Spice Route confirmed 320 covers', href: `/events/${sangeet.id}`, read: true, createdAt: rel(-280) });
  store.put('notices', { level: 'info', title: 'Lumen sent run of show v3', href: '/inbox', read: false, createdAt: rel(-600) });

  void s2;
  return true;
}
