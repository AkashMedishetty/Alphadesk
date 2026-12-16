/**
 * Linking inbound messages to the agency domain: vendor by phone / email, event by vendor.
 */
import type { AgencyEvent, ID, Vendor } from '../../../shared/protocol.ts';
import type { Store } from '../context.ts';

/**
 * Normalises a phone number to E.164 (`+` and digits). WhatsApp webhooks send the full
 * international number without `+` ("919876543210"); vendors may be typed as "+91 98765 43210"
 * or "0091…". Numbers without a country code are returned as bare digits (no `+`).
 */
export function toE164(raw: string): string {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  // Local trunk-prefixed number ("09876543210") — keep as national digits.
  if (digits.startsWith('0')) return digits.replace(/^0+/, '');
  // 11+ digits without a prefix is how WhatsApp sends international numbers.
  if (digits.length >= 11) return `+${digits}`;
  return digits;
}

/** Digits only, suitable for the WhatsApp Cloud API `to` field. */
export function waDigits(raw: string): string {
  return toE164(raw).replace(/^\+/, '');
}

/**
 * True when two numbers refer to the same line. Exact E.164 match, or — when one side has
 * no country code — the national digits (≥ 8) are a suffix of the other.
 */
export function phonesMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const na = toE164(a);
  const nb = toE164(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const da = na.replace(/^\+/, '');
  const db = nb.replace(/^\+/, '');
  if (na.startsWith('+') && nb.startsWith('+')) return false; // both international, different
  const [short, long] = da.length <= db.length ? [da, db] : [db, da];
  return short.length >= 8 && long.endsWith(short);
}

export function findVendorByPhone(store: Store, phone: string): Vendor | undefined {
  const matches = store.list('vendors').filter((v) => phonesMatch(v.phone, phone));
  if (matches.length === 0) return undefined;
  // Prefer an exact E.164 match when several vendors share a suffix.
  const e = toE164(phone);
  return matches.find((v) => v.phone && toE164(v.phone) === e) ?? matches[0];
}

/** Extracts a bare address from `"Name" <addr@x.com>` or `addr@x.com`. */
export function emailAddress(from: string): string | undefined {
  const angle = /<([^>]+)>/.exec(from)?.[1];
  const candidate = (angle ?? from).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate) ? candidate : undefined;
}

export function findVendorByEmail(store: Store, from: string): Vendor | undefined {
  const addr = emailAddress(from);
  if (!addr) return undefined;
  return store.list('vendors').find((v) => v.email && v.email.trim().toLowerCase() === addr);
}

const CLOSED: ReadonlySet<AgencyEvent['status']> = new Set(['done', 'cancelled']);
/** An event still counts as upcoming for this long after it ends (day-of chatter, wrap). */
const UPCOMING_GRACE_MS = 12 * 60 * 60 * 1000;

/** The vendor's single upcoming (not done/cancelled, not long past) event, if exactly one. */
export function soleUpcomingEventFor(store: Store, vendorId: ID, now: Date): ID | undefined {
  const cutoff = now.getTime() - UPCOMING_GRACE_MS;
  const upcoming = store.list('events').filter((ev) => {
    if (CLOSED.has(ev.status) || !ev.vendorIds.includes(vendorId)) return false;
    const end = Date.parse(ev.endsAt ?? ev.startsAt);
    return Number.isFinite(end) ? end >= cutoff : true;
  });
  return upcoming.length === 1 ? upcoming[0].id : undefined;
}
