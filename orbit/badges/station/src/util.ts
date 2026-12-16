/** Small shared helpers (ids, hashing, time, JSON). Node-only. */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const nowIso = (): string => new Date().toISOString();

/** Time-sortable random id: 10 chars of base36 ms timestamp + 10 random base36 chars. */
export function newId(): string {
  const t = Date.now().toString(36).padStart(10, '0');
  let r = '';
  const bytes = randomBytes(10);
  for (const b of bytes) r += (b % 36).toString(36);
  return t + r;
}

/** Unambiguous upper-case alphabet (no 0/O, 1/I/L) for human-typed codes. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function randomCode(prefix: string, length = 6): string {
  const bytes = randomBytes(length);
  let s = prefix;
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}

/** Deterministic code from content (used for CSV rows without an ID so re-imports upsert, not duplicate). */
export function contentCode(prefix: string, parts: string[], length = 7): string {
  const h = createHash('sha256').update(parts.map((p) => p.trim().toLowerCase()).join('\u0000')).digest();
  let s = prefix;
  for (let i = 0; i < length; i++) s += CODE_ALPHABET[h[i]! % CODE_ALPHABET.length];
  return s;
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');

export function randomToken(prefix = '', bytes = 32): string {
  return prefix + randomBytes(bytes).toString('base64url');
}

/** Hash a PIN with scrypt (salted). Format: scrypt$<saltHex>$<hashHex>. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pin, salt, 32);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}

export function verifyPin(pin: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [kind, saltHex, hashHex] = stored.split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  const got = scryptSync(pin, Buffer.from(saltHex, 'hex'), want.length);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (s === null || s === undefined || s === '') return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** Trim a value to a string of at most `max` chars, or undefined when empty / not a string-ish value. */
export function str(v: unknown, max = 200): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  const s = String(v).trim();
  return s ? s.slice(0, max) : undefined;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
