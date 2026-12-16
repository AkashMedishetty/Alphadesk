/**
 * Pure, framework-free snapshot reducer. The runes store wraps this; tests run it in plain Node.
 * Collections are kept as id → item records and replaced immutably (structural sharing), so
 * Svelte deriveds over an untouched collection never recompute.
 */
import type { CollectionName, Collections, ID, ServerMsg, Snapshot } from '../../../shared/protocol.ts';

export type DB = { [K in CollectionName]: Record<ID, Collections[K]> };

export const COLLECTIONS: CollectionName[] = [
  'events',
  'vendors',
  'runsheet',
  'reminders',
  'inbox',
  'approvals',
  'commands',
  'sessions',
  'devices',
  'notices',
];

export function emptyDB(): DB {
  const db = {} as DB;
  for (const c of COLLECTIONS) (db as Record<string, unknown>)[c] = {};
  return db;
}

export function fromSnapshot(s: Partial<Snapshot>): DB {
  const db = emptyDB();
  for (const c of COLLECTIONS) {
    const list = (s[c] ?? []) as Array<{ id: ID }>;
    const rec: Record<ID, unknown> = {};
    for (const item of list) if (item && item.id) rec[item.id] = item;
    (db as Record<string, unknown>)[c] = rec;
  }
  return db;
}

export function toSnapshot(db: DB): Snapshot {
  const s = {} as Snapshot;
  for (const c of COLLECTIONS) (s as Record<string, unknown>)[c] = Object.values(db[c]);
  return s;
}

export function upsert<C extends CollectionName>(db: DB, c: C, item: Collections[C]): DB {
  if (!item || !(item as { id?: ID }).id) return db;
  const id = (item as { id: ID }).id;
  return { ...db, [c]: { ...db[c], [id]: item } };
}

export function patchItem<C extends CollectionName>(db: DB, c: C, id: ID, patch: Partial<Collections[C]>): DB {
  const cur = db[c][id];
  if (!cur) return db;
  return { ...db, [c]: { ...db[c], [id]: { ...cur, ...patch } } };
}

export function removeItem(db: DB, c: CollectionName, id: ID): DB {
  if (!(id in db[c])) return db;
  const next = { ...db[c] } as Record<ID, unknown>;
  delete next[id];
  return { ...db, [c]: next } as DB;
}

/** Applies a server message. Returns the same reference when nothing changed. */
export function applyMsg(db: DB, msg: ServerMsg): DB {
  switch (msg.t) {
    case 'snapshot':
      return fromSnapshot(msg.data);
    case 'upsert':
      if (!COLLECTIONS.includes(msg.c)) return db;
      return upsert(db, msg.c, msg.item);
    case 'remove':
      if (!COLLECTIONS.includes(msg.c)) return db;
      return removeItem(db, msg.c, msg.id);
    case 'command.delta': {
      const cmd = db.commands[msg.id];
      if (!cmd) return db;
      return patchItem(db, 'commands', msg.id, { answer: (cmd.answer ?? '') + msg.text });
    }
    default:
      return db;
  }
}

/**
 * Trims a DB for localStorage persistence: keeps everything small and recent so the cached first
 * paint stays fast and well under the ~5 MB quota.
 */
export function trimForCache(db: DB, now = Date.now()): Snapshot {
  const s = toSnapshot(db);
  const byNewest = <T>(key: (x: T) => string) => (a: T, b: T) => (key(b) < key(a) ? -1 : key(b) > key(a) ? 1 : 0);
  const cutoff = now - 3 * 86400_000;
  s.commands = s.commands.sort(byNewest((c) => c.createdAt)).slice(0, 30);
  s.inbox = s.inbox.sort(byNewest((m) => m.receivedAt)).slice(0, 200);
  s.notices = s.notices.sort(byNewest((n) => n.createdAt)).slice(0, 50);
  s.approvals = s.approvals.filter((a) => a.state === 'pending' || Date.parse(a.decidedAt ?? a.createdAt) > cutoff);
  s.sessions = s.sessions
    .sort(byNewest((x) => x.updatedAt))
    .slice(0, 30)
    .map((x) => ({ ...x, recent: x.recent.slice(-3) }));
  s.events = s.events.filter((e) => e.status !== 'done' || Date.parse(e.endsAt ?? e.startsAt) > now - 30 * 86400_000);
  s.reminders = s.reminders.filter((r) => !r.done || Date.parse(r.dueAt) > cutoff);
  return s;
}
