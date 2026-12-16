import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { CollectionName, Collections, ID, ServerMsg } from '../../../shared/protocol.ts';
import type { Store } from '../context.ts';
import { newId } from '../util/id.ts';
import { COLLECTIONS, tableFor } from './db.ts';

type AnyItem = Record<string, unknown> & { id: ID };
type Broadcast = (msg: ServerMsg) => void;

interface Stmts {
  all: StatementSync;
  recent: StatementSync;
  get: StatementSync;
  upsert: StatementSync;
  del: StatementSync;
  count: StatementSync;
}

/**
 * Fills defaults for a collection item on insert / update. `isNew` is true on put without an existing row.
 * Mutates and returns `item`.
 */
function applyDefaults(c: CollectionName, item: AnyItem, nowIso: string, touch: boolean): AnyItem {
  const setIfMissing = (k: string, v: unknown) => {
    if (item[k] === undefined) item[k] = v;
  };
  switch (c) {
    case 'events':
      setIfMissing('vendorIds', []);
      setIfMissing('issues', []);
      if (touch || item.updatedAt === undefined) item.updatedAt = nowIso;
      break;
    case 'vendors':
      if (touch || item.updatedAt === undefined) item.updatedAt = nowIso;
      break;
    case 'runsheet':
      setIfMissing('done', false);
      break;
    case 'reminders':
      setIfMissing('done', false);
      setIfMissing('createdAt', nowIso);
      break;
    case 'inbox':
      setIfMissing('read', false);
      setIfMissing('receivedAt', nowIso);
      break;
    case 'approvals':
      setIfMissing('state', 'pending');
      setIfMissing('requestedBy', 'agent');
      setIfMissing('payload', {});
      setIfMissing('createdAt', nowIso);
      break;
    case 'commands':
      setIfMissing('state', 'queued');
      setIfMissing('steps', []);
      setIfMissing('answer', '');
      setIfMissing('approvalIds', []);
      setIfMissing('createdAt', nowIso);
      break;
    case 'sessions':
      setIfMissing('source', 'orbit');
      setIfMissing('state', 'starting');
      setIfMissing('recent', []);
      setIfMissing('createdAt', nowIso);
      if (touch || item.updatedAt === undefined) item.updatedAt = nowIso;
      break;
    case 'devices':
      setIfMissing('online', false);
      setIfMissing('capabilities', []);
      setIfMissing('lastSeenAt', nowIso);
      break;
    case 'notices':
      setIfMissing('read', false);
      setIfMissing('createdAt', nowIso);
      break;
  }
  return item;
}

/** Store over node:sqlite. One table per collection (JSON documents). Every write broadcasts. */
export class SqliteStore implements Store {
  private stmts = new Map<CollectionName, Stmts>();
  private kvGet: StatementSync;
  private kvSet: StatementSync;
  private broadcast: Broadcast;

  constructor(
    private db: DatabaseSync,
    broadcast: Broadcast,
    private now: () => Date = () => new Date(),
  ) {
    this.broadcast = broadcast;
    for (const c of COLLECTIONS) {
      const t = tableFor(c);
      this.stmts.set(c, {
        all: db.prepare(`SELECT data FROM ${t} ORDER BY id`),
        recent: db.prepare(`SELECT data FROM ${t} ORDER BY id DESC LIMIT ?`),
        get: db.prepare(`SELECT data FROM ${t} WHERE id = ?`),
        upsert: db.prepare(
          `INSERT INTO ${t} (id, data, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        ),
        del: db.prepare(`DELETE FROM ${t} WHERE id = ?`),
        count: db.prepare(`SELECT COUNT(*) AS n FROM ${t}`),
      });
    }
    this.kvGet = db.prepare('SELECT value FROM kv WHERE key = ?');
    this.kvSet = db.prepare(
      `INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
  }

  private s(c: CollectionName): Stmts {
    const st = this.stmts.get(c);
    if (!st) throw new Error(`Unknown collection: ${c}`);
    return st;
  }

  list<C extends CollectionName>(c: C, filter?: Partial<Collections[C]>): Collections[C][] {
    const rows = this.s(c).all.all() as Array<{ data: string }>;
    const items = rows.map((r) => JSON.parse(r.data) as Collections[C]);
    if (!filter) return items;
    const entries = Object.entries(filter).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return items;
    return items.filter((it) => entries.every(([k, v]) => (it as unknown as Record<string, unknown>)[k] === v));
  }

  /** Most recent `limit` items (by id = creation order), returned oldest-first. */
  recent<C extends CollectionName>(c: C, limit: number): Collections[C][] {
    const rows = this.s(c).recent.all(limit) as Array<{ data: string }>;
    return rows.reverse().map((r) => JSON.parse(r.data) as Collections[C]);
  }

  count(c: CollectionName): number {
    return Number((this.s(c).count.get() as { n: number | bigint }).n);
  }

  get<C extends CollectionName>(c: C, id: ID): Collections[C] | undefined {
    const row = this.s(c).get.get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as Collections[C]) : undefined;
  }

  put<C extends CollectionName>(c: C, item: Omit<Collections[C], 'id'> & { id?: ID }): Collections[C] {
    const nowIso = this.now().toISOString();
    const doc = { ...(item as Record<string, unknown>) } as AnyItem;
    if (!doc.id) doc.id = newId(this.now().getTime());
    applyDefaults(c, doc, nowIso, false);
    return this.write(c, doc, true);
  }

  patch<C extends CollectionName>(c: C, id: ID, patch: Partial<Collections[C]>): Collections[C] | undefined {
    return this.patchInternal(c, id, patch, true);
  }

  /** Patch without broadcasting an upsert (used for high-frequency persistence like streamed deltas). */
  patchQuiet<C extends CollectionName>(c: C, id: ID, patch: Partial<Collections[C]>): Collections[C] | undefined {
    return this.patchInternal(c, id, patch, false);
  }

  private patchInternal<C extends CollectionName>(
    c: C,
    id: ID,
    patch: Partial<Collections[C]>,
    broadcast: boolean,
  ): Collections[C] | undefined {
    const existing = this.get(c, id);
    if (!existing) return undefined;
    const doc = { ...(existing as unknown as AnyItem), ...(patch as Record<string, unknown>), id } as AnyItem;
    const touch = !(patch as Record<string, unknown>).updatedAt;
    applyDefaults(c, doc, this.now().toISOString(), touch);
    return this.write(c, doc, broadcast);
  }

  private write<C extends CollectionName>(c: C, doc: AnyItem, broadcast: boolean): Collections[C] {
    // JSON round-trip drops undefined keys so the broadcast equals what is stored.
    const json = JSON.stringify(doc);
    this.s(c).upsert.run(doc.id, json, this.now().toISOString());
    const stored = JSON.parse(json) as Collections[C];
    if (broadcast) this.broadcast({ t: 'upsert', c, item: stored });
    return stored;
  }

  remove(c: CollectionName, id: ID): boolean {
    const res = this.s(c).del.run(id);
    const removed = Number(res.changes) > 0;
    if (removed) this.broadcast({ t: 'remove', c, id });
    return removed;
  }

  kv = {
    get: <T>(key: string): T | undefined => {
      const row = this.kvGet.get(key) as { value: string } | undefined;
      return row ? (JSON.parse(row.value) as T) : undefined;
    },
    set: <T>(key: string, value: T): void => {
      this.kvSet.run(key, JSON.stringify(value ?? null), this.now().toISOString());
    },
  };

  /** Runs `fn` in a transaction (writes inside still broadcast immediately). */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
