/** Small helpers shared by the AI module (matching, truncation, schema conversion). */
import { z } from 'zod';
import type { AgencyEvent, Vendor } from '../../../shared/protocol.ts';

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '…' : s;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const t = setTimeout(done, ms);
    function done(): void {
      clearTimeout(t);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'for', 'to', 'on', 'at', 'in', 'is', 'my', 'our', 'with', '&', '-', '·', '—']);

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}+@.]+/gu, ' ')
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length > 0 && !STOP.has(t));
}

/** 0..1 similarity of a free-text query against a candidate label (token overlap with prefix credit). */
export function matchScore(query: string, label: string): number {
  const q = tokens(query);
  const l = tokens(label);
  if (q.length === 0 || l.length === 0) return 0;
  const ql = query.toLowerCase().trim();
  const ll = label.toLowerCase();
  if (ll === ql) return 1;
  let hits = 0;
  for (const t of q) {
    if (l.includes(t)) hits += 1;
    else if (t.length >= 3 && l.some((x) => x.startsWith(t) || (x.length >= 4 && t.startsWith(x)))) hits += 0.75;
  }
  let score = hits / q.length;
  if (ll.includes(ql) && ql.length >= 3) score = Math.max(score, 0.9);
  return Math.min(1, score);
}

export function findVendor(vendors: Vendor[], query: string, min = 0.5): Vendor | undefined {
  let best: Vendor | undefined;
  let bestScore = 0;
  const digits = query.replace(/[^\d]/g, '');
  for (const v of vendors) {
    if (digits.length >= 7 && v.phone && v.phone.replace(/[^\d]/g, '').endsWith(digits)) return v;
    if (v.email && query.toLowerCase().includes(v.email.toLowerCase())) return v;
    const s = Math.max(matchScore(query, v.name), matchScore(query, v.category) * 0.8);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return bestScore >= min ? best : undefined;
}

export function findEvent(events: AgencyEvent[], query: string, min = 0.4): AgencyEvent | undefined {
  let best: AgencyEvent | undefined;
  let bestScore = 0;
  for (const e of events) {
    const s = Math.max(matchScore(query, e.title), matchScore(query, e.client) * 0.9, matchScore(query, `${e.title} ${e.client}`));
    // Prefer the soonest upcoming event on ties.
    if (s > bestScore || (s === bestScore && best && Math.abs(Date.parse(e.startsAt) - Date.now()) < Math.abs(Date.parse(best.startsAt) - Date.now()))) {
      bestScore = s;
      best = e;
    }
  }
  return bestScore >= min ? best : undefined;
}

export const PHONE_RE = /^\+?\d[\d\s()-]{6,}\d$/;
export const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function normalizePhone(s: string): string {
  const trimmed = s.trim();
  const plus = trimmed.startsWith('+') ? '+' : '';
  return plus + trimmed.replace(/[^\d]/g, '');
}

const UNSUPPORTED_KEYS = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'pattern',
  'minItems',
  'maxItems',
  'uniqueItems',
  'default',
]);

function sanitize(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitize);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (UNSUPPORTED_KEYS.has(k)) continue;
    out[k] = sanitize(v);
  }
  if (out.type === 'object') {
    out.additionalProperties = false;
    if (!out.properties) out.properties = {};
  }
  return out;
}

/**
 * Zod → JSON Schema accepted by strict tool use / structured outputs: every object closed
 * (`additionalProperties: false`), unsupported constraint keywords removed (zod still
 * enforces them client-side when we validate the input).
 */
export function toStrictJsonSchema(schema: z.ZodType): { type: 'object'; [k: string]: unknown } {
  const raw = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  const clean = sanitize(raw) as { type: 'object'; [k: string]: unknown };
  return clean;
}

const GENERIC = new Set(['wedding', 'event', 'party', 'day', 'night', 'dinner', 'lunch', 'the', 'and', 'with']);

/** The event a free-form sentence mentions ("…guest arrival for the sangeet"), by distinctive title/client words. */
export function findEventMention(events: AgencyEvent[], text: string): AgencyEvent | undefined {
  const words = new Set(tokens(text));
  let best: AgencyEvent | undefined;
  let bestHits = 0;
  for (const e of events) {
    if (e.status === 'done' || e.status === 'cancelled') continue;
    const keys = new Set(tokens(`${e.title} ${e.client}`).filter((t) => t.length >= 4 && !GENERIC.has(t)));
    let hits = 0;
    for (const k of keys) if (words.has(k)) hits++;
    if (hits > bestHits || (hits === bestHits && hits > 0 && best && Date.parse(e.startsAt) < Date.parse(best.startsAt))) {
      best = e;
      bestHits = hits;
    }
  }
  return bestHits > 0 ? best : undefined;
}
