/**
 * Tiny async key-value store on IndexedDB (one object store), with an in-memory fallback when
 * IndexedDB is unavailable (private mode, tests, very old WebViews). Values are structured-cloned.
 */

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

export class MemoryKV implements KV {
  private m = new Map<string, unknown>();
  async get<T>(key: string) {
    const v = this.m.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown) {
    this.m.set(key, structuredClone(value));
  }
  async del(key: string) {
    this.m.delete(key);
  }
  async keys(prefix = '') {
    return [...this.m.keys()].filter((k) => k.startsWith(prefix));
  }
}

const STORE = 'kv';

export class IdbKV implements KV {
  private dbp: Promise<IDBDatabase>;
  constructor(name = 'orbit-badge-kiosk') {
    this.dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
  }
  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.dbp;
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error ?? req.error);
      t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
    });
  }
  get<T>(key: string) {
    return this.tx<T | undefined>('readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  }
  async set(key: string, value: unknown) {
    await this.tx('readwrite', (s) => s.put(value, key));
  }
  async del(key: string) {
    await this.tx('readwrite', (s) => s.delete(key));
  }
  async keys(prefix = '') {
    const all = (await this.tx('readonly', (s) => s.getAllKeys())) as IDBValidKey[];
    return all.map(String).filter((k) => k.startsWith(prefix));
  }
}

/** IndexedDB when it opens, otherwise memory. Never throws. */
export async function openKV(name?: string): Promise<KV> {
  if (typeof indexedDB === 'undefined') return new MemoryKV();
  try {
    const kv = new IdbKV(name);
    await kv.keys('__probe__');
    return kv;
  } catch {
    return new MemoryKV();
  }
}
