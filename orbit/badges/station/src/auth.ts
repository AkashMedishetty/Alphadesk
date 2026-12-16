/**
 * Station auth:
 * - Staff PIN → short-lived staff session token (12 h).
 * - Kiosk pairing: the PIN entered once on a tablet → long-lived kiosk token (search, check-in, walk-up, print).
 * - API keys for /api/v1/* (the agency's on-site software): random, stored as sha256, shown once.
 * All tokens are stored hashed.
 */
import { randomInt } from 'node:crypto';
import type { Db } from './db.ts';
import { HttpError } from './http.ts';
import type { Settings } from './settings.ts';
import { hashPin, newId, nowIso, randomToken, sha256Hex, verifyPin } from './util.ts';

export type Role = 'staff' | 'kiosk';

export interface AuthInfo {
  role: Role | 'apikey' | null;
  name?: string;
  apiKeyId?: string;
}

export const STAFF_TTL_MS = 12 * 3600_000;
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

export class Auth {
  private failures = new Map<string, { count: number; until: number }>();

  private db: Db;
  private settings: Settings;

  constructor(
    db: Db,
    settings: Settings) {
    this.db = db;
    this.settings = settings;
  }

  hasPin(): boolean {
    return !!this.settings.getRaw<string | null>('pinHash', null);
  }

  setPin(pin: string): void {
    if (!/^\d{4,12}$/.test(pin)) throw new HttpError(400, 'PIN must be 4-12 digits');
    this.settings.setRaw('pinHash', hashPin(pin));
    // a new PIN revokes all staff sessions (kiosk tokens stay paired)
    this.db.run("DELETE FROM sessions WHERE role = 'staff'");
  }

  checkPin(pin: string): boolean {
    return verifyPin(pin, this.settings.getRaw<string | null>('pinHash', null));
  }

  /** Throttled PIN verification (5 wrong PINs per client → locked for 60 s). */
  verifyPinThrottled(pin: unknown, clientKey: string): void {
    const now = Date.now();
    const f = this.failures.get(clientKey) ?? { count: 0, until: 0 };
    if (f.until > now) throw new HttpError(429, `Too many wrong PINs. Try again in ${Math.ceil((f.until - now) / 1000)} s.`);
    if (f.until && f.until <= now) {
      f.count = 0;
      f.until = 0;
    }
    if (typeof pin !== 'string' && typeof pin !== 'number') throw new HttpError(400, 'pin is required');
    if (!this.checkPin(String(pin))) {
      f.count++;
      if (f.count >= MAX_FAILURES) f.until = now + LOCK_MS;
      this.failures.set(clientKey, f);
      if (this.failures.size > 1000) this.failures.delete(this.failures.keys().next().value!);
      throw new HttpError(401, 'Wrong PIN');
    }
    this.failures.delete(clientKey);
  }

  createSession(role: Role, name?: string): { token: string; role: Role; expiresAt: string | null } {
    const token = randomToken(role === 'staff' ? 'sst_' : 'kio_');
    const expiresAt = role === 'staff' ? new Date(Date.now() + STAFF_TTL_MS).toISOString() : null;
    this.db.run(
      'INSERT INTO sessions(token_hash, role, name, created_at, expires_at, last_seen_at) VALUES(?,?,?,?,?,?)',
      sha256Hex(token),
      role,
      name ?? null,
      nowIso(),
      expiresAt,
      nowIso(),
    );
    // keep the table small
    this.db.run("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?", nowIso());
    return { token, role, expiresAt };
  }

  revokeSession(token: string): void {
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', sha256Hex(token));
  }

  revokeAllKiosks(): number {
    return this.db.run("DELETE FROM sessions WHERE role = 'kiosk'").changes;
  }

  authenticateToken(token: string | undefined): AuthInfo {
    if (!token) return { role: null };
    if (token.startsWith('obk_')) return this.authenticateApiKey(token);
    const row = this.db.get<{ role: Role; name: string | null; expires_at: string | null }>(
      'SELECT role, name, expires_at FROM sessions WHERE token_hash = ?',
      sha256Hex(token),
    );
    if (!row) return { role: null };
    if (row.expires_at && row.expires_at < nowIso()) {
      this.revokeSession(token);
      return { role: null };
    }
    return { role: row.role, name: row.name ?? undefined };
  }

  // ---- API keys -----------------------------------------------------------------------------

  createApiKey(name: string): { id: string; name: string; key: string; prefix: string; createdAt: string } {
    const key = randomToken('obk_', 24);
    const id = newId();
    const prefix = key.slice(0, 10);
    const createdAt = nowIso();
    this.db.run('INSERT INTO api_keys(id, name, key_hash, prefix, created_at) VALUES(?,?,?,?,?)', id, name, sha256Hex(key), prefix, createdAt);
    return { id, name, key, prefix, createdAt };
  }

  listApiKeys(): { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[] {
    return this.db
      .all<{ id: string; name: string; prefix: string; created_at: string; last_used_at: string | null }>(
        'SELECT id, name, prefix, created_at, last_used_at FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at',
      )
      .map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
  }

  revokeApiKey(id: string): boolean {
    return this.db.run('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', nowIso(), id).changes > 0;
  }

  authenticateApiKey(key: string | undefined): AuthInfo {
    if (!key || !key.startsWith('obk_')) return { role: null };
    const row = this.db.get<{ id: string; name: string }>('SELECT id, name FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL', sha256Hex(key));
    if (!row) return { role: null };
    this.db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', nowIso(), row.id);
    return { role: 'apikey', name: row.name, apiKeyId: row.id };
  }
}

/** Ensure a PIN exists. Returns the generated PIN when one was created (print it once). */
export function ensurePin(auth: Auth, configured?: string): { generated?: string } {
  if (configured) {
    if (!auth.checkPin(configured)) auth.setPin(configured);
    return {};
  }
  if (auth.hasPin()) return {};
  const pin = String(randomInt(100000, 1000000));
  auth.setPin(pin);
  return { generated: pin };
}
