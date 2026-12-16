import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, escapeHtml, streamRenderer } from '../src/lib/markdown.ts';
import { applyMsg, emptyDB, fromSnapshot, mergeSnapshot, pruneDB, trimForCache, toSnapshot } from '../src/lib/sync.ts';
import { todayTimeline, groupThreads, needsYou, dayOfFocus, eventBucket, upcomingEvents, reminderGroup } from '../src/lib/derive.ts';
import { countdown, setTimeZone, dayKey } from '../src/lib/time.ts';
import type { Command, InboxMessage, RunSheetItem, Reminder, AgencyEvent, Approval } from '../../shared/protocol.ts';

setTimeZone('Asia/Kolkata');

test('markdown escapes HTML and never emits raw tags', () => {
  const html = renderMarkdown('<script>alert(1)</script> **hi** <img src=x onerror=1>');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('<strong>hi</strong>'));
});

test('markdown formats lists, code, emphasis, links', () => {
  const html = renderMarkdown('Para *it* and `x<y`\n\n- one\n- **two**\n\n1. a\n2. b\n\n```\n<b>raw</b>\n```');
  assert.equal(
    html,
    '<p>Para <em>it</em> and <code>x&lt;y</code></p><ul><li>one</li><li><strong>two</strong></li></ul><ol><li>a</li><li>b</li></ol><pre><code>&lt;b&gt;raw&lt;/b&gt;</code></pre>',
  );
});

test('markdown links are restricted to safe schemes', () => {
  assert.ok(renderMarkdown('[x](javascript:alert(1))').indexOf('<a') === -1);
  assert.ok(renderMarkdown('[x](https://a.b/c?d=1&e=2)').includes('href="https://a.b/c?d=1&amp;e=2"'));
  assert.ok(renderMarkdown('[open](/approvals/1)').includes('href="#/approvals/1"'));
  assert.ok(renderMarkdown('[q](https://x" onclick="y)').indexOf('onclick="y') === -1);
  assert.equal(escapeHtml(`"'`), '&quot;&#39;');
});

test('markdown tolerates partial streaming input', () => {
  assert.equal(renderMarkdown('**bold in prog'), '<p>**bold in prog</p>');
  assert.ok(renderMarkdown('```\nunterminated').startsWith('<pre><code>unterminated'));
});

const cmd = (over: Partial<Command> = {}): Command => ({
  id: 'c1', userId: 'u', text: 'hi', state: 'thinking', steps: [], answer: '', approvalIds: [], createdAt: '2026-12-16T10:00:00Z', ...over,
});

test('reducer applies snapshot, upsert, remove, delta with structural sharing', () => {
  let db = emptyDB();
  db = applyMsg(db, { t: 'snapshot', data: { ...toSnapshot(emptyDB()), commands: [cmd()] } });
  assert.equal(db.commands.c1.text, 'hi');
  const before = db;
  db = applyMsg(db, { t: 'command.delta', id: 'c1', text: 'Hel' });
  db = applyMsg(db, { t: 'command.delta', id: 'c1', text: 'lo' });
  assert.equal(db.commands.c1.answer, 'Hello');
  assert.equal(db.events, before.events, 'untouched collections keep identity');
  assert.equal(applyMsg(db, { t: 'command.delta', id: 'nope', text: 'x' }), db);
  db = applyMsg(db, { t: 'upsert', c: 'commands', item: cmd({ id: 'c2' }) });
  assert.equal(Object.keys(db.commands).length, 2);
  db = applyMsg(db, { t: 'remove', c: 'commands', id: 'c1' });
  assert.deepEqual(Object.keys(db.commands), ['c2']);
  assert.equal(applyMsg(db, { t: 'pong', at: 1 }), db);
});

test('trimForCache caps commands and drops old decided approvals', () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const commands = Array.from({ length: 50 }, (_, i) => cmd({ id: 'c' + i, createdAt: new Date(now - i * 1000).toISOString() }));
  const ap = (id: string, state: Approval['state'], at: string): Approval => ({
    id, kind: 'other', title: id, summary: '', payload: {}, state, requestedBy: 'agent', createdAt: at, decidedAt: at,
  });
  const db = fromSnapshot({
    commands,
    approvals: [ap('old', 'executed', '2026-11-01T00:00:00Z'), ap('p', 'pending', '2026-11-01T00:00:00Z'), ap('new', 'executed', '2026-12-16T09:00:00Z')],
  });
  const s = trimForCache(db, now);
  assert.equal(s.commands.length, 30);
  assert.equal(s.commands[0].id, 'c0');
  assert.deepEqual(s.approvals.map((a) => a.id).sort(), ['new', 'p']);
});

test('today timeline merges events, delayed run-sheet items and reminders in order', () => {
  const now = new Date('2026-12-16T06:00:00Z'); // 11:30 IST
  const ev: AgencyEvent = { id: 'e1', title: 'Sangeet', client: 'Sharma', startsAt: '2026-12-16T12:30:00Z', status: 'confirmed', vendorIds: [], issues: [], updatedAt: '' };
  const tomorrow: AgencyEvent = { ...ev, id: 'e2', startsAt: '2026-12-17T12:30:00Z' };
  const run: RunSheetItem = { id: 'r1', eventId: 'e1', at: '2026-12-16T08:00:00Z', title: 'Decor setup', done: false, delayedMin: 30 };
  const rem: Reminder = { id: 'm1', userId: 'u', text: 'Call caterer', dueAt: '2026-12-16T08:15:00Z', done: false, createdAt: '' };
  const t = todayTimeline({ events: [ev, tomorrow], runsheet: [run], reminders: [rem] }, now);
  assert.deepEqual(t.map((x) => x.key), ['mm1', 'rr1', 'ee1']);
  assert.equal(t[1].at, '2026-12-16T08:30:00.000Z');
  assert.equal(t[1].sub, 'Sangeet');
  assert.equal(dayKey('2026-12-16T20:00:00Z'), '2026-12-17', 'day boundary respects user timezone');
});

test('threads group by key with most severe unread triage', () => {
  const m = (id: string, at: string, over: Partial<InboxMessage> = {}): InboxMessage => ({
    id, channel: 'whatsapp', direction: 'in', from: 'Rose Florist', body: id, threadKey: 'rose', read: false, receivedAt: at, ...over,
  });
  const th = groupThreads([
    m('a', '2026-12-16T01:00:00Z', { triage: 'fyi' }),
    m('b', '2026-12-16T02:00:00Z', { triage: 'urgent' }),
    m('c', '2026-12-16T03:00:00Z', { direction: 'out', from: 'me', to: 'Rose Florist', read: true }),
    m('d', '2026-12-16T00:30:00Z', { threadKey: 'x', from: 'Venue', channel: 'email' }),
  ]);
  assert.equal(th.length, 2);
  assert.equal(th[0].key, 'rose');
  assert.equal(th[0].triage, 'urgent');
  assert.equal(th[0].unread, 2);
  assert.equal(th[0].last.id, 'c');
  assert.equal(th[0].title, 'Rose Florist');
});

test('needsYou counts pending approvals, urgent unread and reminders due within the hour', () => {
  const now = new Date('2026-12-16T10:00:00Z');
  const n = needsYou(
    {
      approvals: [{ state: 'pending' }, { state: 'executed' }] as Approval[],
      inbox: [{ direction: 'in', read: false, triage: 'urgent' }, { direction: 'in', read: true, triage: 'urgent' }] as InboxMessage[],
      reminders: [
        { done: false, dueAt: '2026-12-16T10:30:00Z' },
        { done: false, dueAt: '2026-12-16T12:00:00Z' },
        { done: true, dueAt: '2026-12-16T09:00:00Z' },
      ] as Reminder[],
    },
    now,
  );
  assert.deepEqual(n, { approvals: 1, urgent: 1, due: 1 });
});

test('day-of focus picks current and next by effective time', () => {
  const it = (id: string, at: string, over: Partial<RunSheetItem> = {}): RunSheetItem => ({ id, eventId: 'e', at, title: id, done: false, ...over });
  const items = [it('a', '2026-12-16T10:00:00Z', { done: true }), it('b', '2026-12-16T10:30:00Z'), it('c', '2026-12-16T11:00:00Z'), it('d', '2026-12-16T12:00:00Z')];
  let f = dayOfFocus(items, Date.parse('2026-12-16T10:40:00Z'));
  assert.equal(f.current?.id, 'b');
  assert.equal(f.next?.id, 'c');
  assert.deepEqual(f.remaining.map((x) => x.id), ['d']);
  f = dayOfFocus(items, Date.parse('2026-12-16T09:00:00Z'));
  assert.equal(f.current, undefined);
  assert.equal(f.next?.id, 'b');
  // A delay pushes "b" past "c".
  f = dayOfFocus([items[1], items[2]].map((x) => (x.id === 'b' ? { ...x, delayedMin: 45 } : x)), Date.parse('2026-12-16T11:05:00Z'));
  assert.equal(f.current?.id, 'c');
});

test('event buckets, upcoming window and reminder groups', () => {
  assert.equal(eventBucket({ status: 'wrap' } as AgencyEvent), 'live');
  assert.equal(eventBucket({ status: 'planning' } as AgencyEvent), 'upcoming');
  assert.equal(eventBucket({ status: 'cancelled' } as AgencyEvent), 'done');
  const now = new Date('2026-12-16T06:00:00Z');
  const e = (id: string, startsAt: string, status: AgencyEvent['status'] = 'confirmed') => ({ id, startsAt, status }) as AgencyEvent;
  const up = upcomingEvents([e('far', '2026-12-30T06:00:00Z'), e('soon', '2026-12-18T06:00:00Z'), e('earlier-today', '2026-12-16T03:00:00Z'), e('old', '2026-12-10T06:00:00Z')], now);
  assert.deepEqual(up.map((x) => x.id), ['earlier-today', 'soon']);
  const r = (dueAt: string, done = false) => ({ dueAt, done }) as Reminder;
  assert.equal(reminderGroup(r('2026-12-15T06:00:00Z'), now), 'overdue');
  assert.equal(reminderGroup(r('2026-12-16T05:00:00Z'), now), 'today');
  assert.equal(reminderGroup(r('2026-12-17T06:00:00Z'), now), 'upcoming');
  assert.equal(reminderGroup(r('2026-12-17T06:00:00Z', true), now), 'done');
});

test('countdown formatting', () => {
  assert.equal(countdown(65_000), '1:05');
  assert.equal(countdown(3_725_000), '1:02:05');
  assert.equal(countdown(-30_000), '-0:30');
});

test('mergeSnapshot reuses unchanged items and collections, keeps optimistic commands', () => {
  const cmd = (id: string, answer = '') => ({ id, userId: 'u', text: 'x', state: 'done', steps: [], answer, approvalIds: [], createdAt: '2026-12-16T10:00:00.000Z' }) as Command;
  const prev = fromSnapshot({ commands: [cmd('a'), cmd('b'), cmd('tmp-1')], events: [{ id: 'e1', title: 'Gala', updatedAt: '1' } as unknown as AgencyEvent] });
  // same content, new objects (as JSON from the hub)
  const same = mergeSnapshot(prev, JSON.parse(JSON.stringify(toSnapshot(prev))), (c, id) => c === 'commands' && id.startsWith('tmp-'));
  assert.equal(same, prev, 'nothing changed → same DB reference');

  const snap = { ...toSnapshot(prev), commands: [cmd('a'), cmd('b', 'changed')], events: JSON.parse(JSON.stringify(toSnapshot(prev).events)) };
  const next = mergeSnapshot(prev, snap, (c, id) => c === 'commands' && id.startsWith('tmp-'));
  assert.notEqual(next, prev);
  assert.equal(next.events, prev.events, 'untouched collection keeps its record');
  assert.equal(next.commands.a, prev.commands.a, 'unchanged item keeps identity');
  assert.notEqual(next.commands.b, prev.commands.b);
  assert.equal(next.commands.b.answer, 'changed');
  assert.ok(next.commands['tmp-1'], 'optimistic command carried over');
  const dropped = mergeSnapshot(prev, { ...snap, commands: [cmd('a')] });
  assert.equal(dropped.commands['tmp-1'], undefined);
  assert.equal(dropped.commands.b, undefined);
});

test('pruneDB keeps the newest items of capped collections only', () => {
  const notices = Array.from({ length: 10 }, (_, i) => ({ id: 'n' + i, level: 'info', title: 't', createdAt: `2026-12-16T10:0${i}:00.000Z`, read: false }));
  const db = fromSnapshot({ notices: notices as never, events: [{ id: 'e' } as never] });
  const out = pruneDB(db, { notices: 3 });
  assert.deepEqual(Object.keys(out.notices).sort(), ['n7', 'n8', 'n9']);
  assert.equal(out.events, db.events);
  assert.equal(pruneDB(db, { notices: 50 }), db);
});

test('streamRenderer renders completed blocks once and matches the full render when done', () => {
  const r = streamRenderer();
  const full = 'Intro **bold**\n\n- one\n- two\n\n```\na\n\nb\n```\n\nTail *it*';
  let last = { head: '', tail: '' };
  const heads: string[] = [];
  for (let i = 1; i <= full.length; i++) {
    last = r(full.slice(0, i));
    heads.push(last.head);
  }
  // the head only ever grows by whole blocks; a blank line inside a code fence is not a cut
  for (let i = 1; i < heads.length; i++) assert.ok(heads[i].startsWith(heads[i - 1]));
  assert.ok(!heads.some((h) => h.includes('<pre><code>a</code></pre>')), 'fence is never split');
  assert.equal(last.head + last.tail, renderMarkdown('Intro **bold**') + renderMarkdown('- one\n- two') + renderMarkdown('```\na\n\nb\n```') + renderMarkdown('Tail *it*'));
  // a reset (text no longer extends the previous) starts over
  assert.equal(r('New').head, '');
});
