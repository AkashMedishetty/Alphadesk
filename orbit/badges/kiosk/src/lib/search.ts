/**
 * In-memory attendee search for instant check-in (budget: keystroke → results < 50 ms for 20k
 * attendees on a Snapdragon 625).
 *
 * - Every query token must prefix-match some token of the attendee ("ani ra" → "Anita Rao").
 * - Accents/case/punctuation are folded; codes match exactly or by prefix.
 * - Light typo tolerance: if a strict pass finds too few hits, tokens of 4+ chars may match a
 *   name token prefix within 1 edit (substitution / insertion / deletion / transposition).
 * - Typing more characters narrows the previous result set instead of rescanning everything.
 */

export interface Searchable {
  id: string;
  code: string;
  first: string;
  last: string;
  company?: string;
  email?: string;
  category?: string;
}

export interface SearchHit<T> {
  item: T;
  score: number;
  fuzzy: boolean;
}

const COMBINING = /[̀-ͯ]/g;

/** Lower-case, strip accents, map punctuation to spaces. */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(COMBINING, '').toLowerCase().replace(/[^\p{L}\p{N}@]+/gu, ' ').trim();
}

export function tokenize(s: string): string[] {
  const f = fold(s);
  return f ? f.split(' ').filter(Boolean) : [];
}

/**
 * True if `token` starts with something within one edit of `q` (Damerau, prefix variant).
 * E.g. q="jhon" ~ "john…", q="mcihael" ~ "michael".
 */
export function fuzzyPrefix(q: string, token: string): boolean {
  const n = q.length;
  if (n === 0) return true;
  // Compare q with prefixes of token of length n-1, n, n+1 using a bounded DP (max distance 1).
  for (const len of [n, n - 1, n + 1]) {
    if (len <= 0 || len > token.length) continue;
    if (withinOne(q, token.slice(0, len))) return true;
  }
  return false;
}

function withinOne(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        if (diff >= 0) {
          // allow one adjacent transposition
          return diff === i - 1 && a[diff] === b[i] && a[i] === b[diff] && a.slice(i + 1) === b.slice(i + 1);
        }
        diff = i;
      }
    }
    return true;
  }
  // one insertion/deletion
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) {
      i++;
      j++;
    } else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

interface Entry<T> {
  item: T;
  /** name tokens (first + last) */
  name: string[];
  /** all tokens incl. company, email local part, code */
  all: string[];
  code: string;
  full: string;
}

export class AttendeeIndex<T extends Searchable> {
  private entries: Entry<T>[] = [];
  private byId = new Map<string, number>();
  private last: { q: string; idx: number[] } | null = null;

  constructor(items: T[] = []) {
    this.setAll(items);
  }

  get size(): number {
    return this.entries.length;
  }

  private make(item: T): Entry<T> {
    const name = [...tokenize(item.first), ...tokenize(item.last)];
    const email = item.email ? tokenize(item.email.split('@')[0] ?? '') : [];
    const code = fold(item.code).replace(/ /g, '');
    return {
      item,
      name,
      all: [...name, ...tokenize(item.company ?? ''), ...email, code],
      code,
      full: name.join(' '),
    };
  }

  setAll(items: T[]): void {
    this.entries = items.map((i) => this.make(i));
    this.byId = new Map(this.entries.map((e, i) => [e.item.id, i]));
    this.last = null;
  }

  upsert(item: T): void {
    const i = this.byId.get(item.id);
    if (i === undefined) {
      this.byId.set(item.id, this.entries.length);
      this.entries.push(this.make(item));
    } else this.entries[i] = this.make(item);
    this.last = null;
  }

  /** All items in insertion order. */
  all(): T[] {
    return this.entries.map((e) => e.item);
  }

  remove(id: string): void {
    const i = this.byId.get(id);
    if (i === undefined) return;
    this.entries.splice(i, 1);
    this.byId = new Map(this.entries.map((e, k) => [e.item.id, k]));
    this.last = null;
  }

  get(id: string): T | undefined {
    const i = this.byId.get(id);
    return i === undefined ? undefined : this.entries[i]!.item;
  }

  findByCode(code: string): T | undefined {
    const c = fold(code).replace(/ /g, '');
    if (!c) return undefined;
    return this.entries.find((e) => e.code === c)?.item;
  }

  /** Search. Returns hits sorted best-first. */
  search(query: string, limit = 30): SearchHit<T>[] {
    const qTokens = tokenize(query);
    if (qTokens.length === 0) return [];
    const qKey = qTokens.join(' ');
    const compact = qKey.replace(/ /g, '');

    // Narrow from the previous result set when the user just typed more characters.
    let candidates: number[] | null = null;
    if (this.last && qKey.startsWith(this.last.q) && this.last.q.length > 0 && !qKey.slice(this.last.q.length).includes(' ')) {
      // Only valid if the previous query's tokens are each still prefixes of the new ones (true when we only appended).
      candidates = this.last.idx;
    }

    const strict: number[] = [];
    const scores = new Map<number, number>();
    const scan = candidates ?? this.entries.map((_, i) => i);
    for (const i of scan) {
      const e = this.entries[i]!;
      const s = scoreStrict(e, qTokens, compact);
      if (s > 0) {
        strict.push(i);
        scores.set(i, s);
      }
    }
    // Remember the strict set for narrowing; cap memory for very short queries.
    this.last = strict.length < 5000 ? { q: qKey, idx: strict } : null;

    const hits: SearchHit<T>[] = strict.map((i) => ({ item: this.entries[i]!.item, score: scores.get(i)!, fuzzy: false }));

    if (hits.length < 3 && qTokens.some((t) => t.length >= 4)) {
      const seen = new Set(strict);
      for (let i = 0; i < this.entries.length; i++) {
        if (seen.has(i)) continue;
        const e = this.entries[i]!;
        const s = scoreFuzzy(e, qTokens);
        if (s > 0) hits.push({ item: e.item, score: s, fuzzy: true });
      }
    }

    hits.sort((a, b) => b.score - a.score || cmpName(a.item, b.item));
    return hits.slice(0, limit);
  }
}

function cmpName(a: Searchable, b: Searchable): number {
  return (a.first + ' ' + a.last).localeCompare(b.first + ' ' + b.last);
}

function scoreStrict<T>(e: Entry<T>, q: string[], compact: string): number {
  if (e.code && compact.length >= 3 && e.code === compact) return 1000;
  let score = 0;
  for (let k = 0; k < q.length; k++) {
    const t = q[k]!;
    let best = 0;
    for (let j = 0; j < e.all.length; j++) {
      const tok = e.all[j]!;
      if (!tok.startsWith(t)) continue;
      const isName = j < e.name.length;
      const exact = tok.length === t.length;
      let s = isName ? 10 : 4;
      if (exact) s += 5;
      if (isName && j === 0) s += 3; // first name
      if (s > best) best = s;
    }
    if (best === 0) {
      // code prefix (e.g. scanning "ORB-12" style codes typed by hand)
      if (e.code.startsWith(compact) && compact.length >= 2) return 50;
      return 0;
    }
    score += best;
  }
  if (e.full.startsWith(q.join(' '))) score += 8;
  return score;
}

function scoreFuzzy<T>(e: Entry<T>, q: string[]): number {
  let score = 0;
  for (const t of q) {
    let best = 0;
    for (let j = 0; j < e.all.length; j++) {
      const tok = e.all[j]!;
      if (tok.startsWith(t)) best = Math.max(best, j < e.name.length ? 6 : 3);
      else if (t.length >= 4 && j < e.name.length && fuzzyPrefix(t, tok)) best = Math.max(best, 3);
    }
    if (best === 0) return 0;
    score += best;
  }
  return score;
}
