/**
 * Pure helpers for mail: HTML → safe limited rich text, Message-ID / subject normalisation for
 * threading, and address formatting. No I/O.
 */
import { createHash } from 'node:crypto';

// ───────────────────────────── HTML sanitising ─────────────────────────────

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™',
  euro: '€', pound: '£', yen: '¥', rupee: '₹', deg: '°', times: '×', laquo: '«', raquo: '»', zwnj: '', zwj: '', shy: '',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
      return String.fromCodePoint(code);
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Tags kept (mapped to what Qt's StyledText renders). Everything else is dropped, its text kept. */
const KEEP: Record<string, string> = {
  b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', p: 'p', ul: 'ul', ol: 'ol', li: 'li', pre: 'pre', a: 'a',
  blockquote: 'p',
};
/** Tags whose content is never shown. */
const DROP_CONTENT = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'math', 'object', 'iframe', 'select', 'textarea']);
/** Block-ish tags that become a line break. */
const BREAKS = new Set(['br', 'div', 'tr', 'table', 'section', 'article', 'header', 'footer', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'wbr', 'col', 'area', 'base', 'source']);

function safeHref(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const href = decodeEntities(raw).trim();
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f]/.test(href)) return undefined;
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined;
}

function attr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

/**
 * Rebuilds HTML from scratch keeping only a few formatting tags (b, i, u, p, lists, pre and
 * http/https/mailto links) — the subset Qt StyledText renders. Text is re-escaped, attributes are
 * dropped (except a safe href), images and remote content never survive, so the output cannot load
 * anything or run anything. Returns "" when nothing readable is left.
 */
export function sanitizeHtml(html: string, maxLength = 200_000): string {
  const out: string[] = [];
  const open: string[] = [];
  let dropDepth = 0;
  let dropTag = '';
  let len = 0;
  const push = (s: string) => {
    out.push(s);
    len += s.length;
  };
  const tokens = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').split(/(<\/?[a-zA-Z][^>]*>|<![^>]*>)/);
  for (const tok of tokens) {
    if (len > maxLength) break;
    if (!tok) continue;
    if (tok[0] !== '<' || tok.length < 3 || tok[1] === '!') {
      if (tok[0] === '<' && tok[1] === '!') continue; // doctype etc.
      if (dropDepth > 0) continue;
      const text = decodeEntities(tok).replace(/[\t\r\n ]+/g, ' ');
      if (text) push(escapeHtml(text));
      continue;
    }
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>$/.exec(tok);
    if (!m) continue;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (DROP_CONTENT.has(tag)) {
      if (!closing && !/\/\s*$/.test(m[3])) {
        if (dropDepth === 0) dropTag = tag;
        if (tag === dropTag) dropDepth++;
      } else if (closing && tag === dropTag && dropDepth > 0) dropDepth--;
      continue;
    }
    if (dropDepth > 0) continue;
    if (BREAKS.has(tag)) {
      if (HEADINGS.has(tag)) push(closing ? '</b><br>' : '<br><b>');
      else push('<br>');
      continue;
    }
    if (tag === 'td' || tag === 'th') {
      if (closing) push(' ');
      continue;
    }
    const mapped = KEEP[tag];
    if (!mapped) continue;
    if (closing) {
      const at = open.lastIndexOf(mapped);
      if (at < 0) continue;
      while (open.length > at) push(`</${open.pop()}>`);
      continue;
    }
    if (VOID.has(tag)) continue;
    if (mapped === 'a') {
      const href = safeHref(attr(m[3], 'href'));
      if (!href) continue; // keep the text, drop the link
      push(`<a href="${escapeHtml(href)}">`);
    } else push(`<${mapped}>`);
    open.push(mapped);
  }
  while (open.length) push(`</${open.pop()}>`);
  const result = out
    .join('')
    .replace(/(\s*<br>\s*){3,}/g, '<br><br>')
    .replace(/^(\s*<br>\s*)+/, '')
    .replace(/(\s*<br>\s*)+$/, '')
    .trim();
  return result.replace(/<[^>]+>/g, '').trim() ? result : '';
}

/** Plain text from sanitizeHtml() output: paragraphs and list items become line breaks, entities decoded. */
export function richToPlain(rich: string): string {
  return decodeEntities(
    rich
      .replace(/<br>/g, '\n')
      .replace(/<\/(p|pre|ul|ol)>/g, '\n\n')
      .replace(/<li>/g, '\n• ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ───────────────────────────── threading ─────────────────────────────

/** "<abc@host>" → "abc@host" (the canonical form stored as InboxMessage.externalId). */
export function normMessageId(id: string | undefined | null): string | undefined {
  if (!id) return undefined;
  const m = /<([^<>\s]+)>/.exec(id);
  const v = (m ? m[1] : id).trim().replace(/^<|>$/g, '');
  return v && !/\s/.test(v) ? v : undefined;
}

/** References / In-Reply-To header values → canonical ids, oldest first. */
export function parseIdList(v: string | string[] | undefined | null): string[] {
  if (!v) return [];
  const list = Array.isArray(v) ? v : [v];
  const out: string[] = [];
  for (const item of list) {
    const found = item.match(/<[^<>\s]+>/g) ?? item.split(/\s+/);
    for (const f of found) {
      const id = normMessageId(f);
      if (id && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

const REPLY_PREFIX = /^\s*((re|fw|fwd|aw|sv|vs|antw|wg|rif|r|tr|res|enc)(\[\d+\])?\s*[:：]\s*|\[[^\]]{1,40}\]\s*)/i;

export function isReplySubject(s: string | undefined): boolean {
  return !!s && /^\s*(re|fw|fwd|aw|sv|antw|wg|rif|res|tr)(\[\d+\])?\s*[:：]/i.test(s);
}

/** "Re: [Tag] Fwd: Menu" → "menu" (for subject-based thread matching). */
export function normSubject(s: string | undefined): string {
  let v = (s ?? '').trim();
  for (let i = 0; i < 10 && REPLY_PREFIX.test(v); i++) v = v.replace(REPLY_PREFIX, '');
  return v.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function threadKeyFromId(id: string): string {
  return `mail:${id}`;
}

export function subjectThreadKey(subject: string | undefined, participants: string[]): string {
  const h = createHash('sha1')
    .update(`${normSubject(subject)}\n${[...new Set(participants.map((p) => p.toLowerCase()))].sort().join(',')}`)
    .digest('hex')
    .slice(0, 16);
  return `mail:s:${h}`;
}

/** "Re: x" for replies (no double prefix), "Fwd: x" for forwards. */
export function replySubject(subject: string | undefined, kind: 'reply' | 'forward'): string {
  const base = (subject ?? '').trim();
  if (kind === 'reply') return /^\s*re\s*:/i.test(base) ? base : `Re: ${base || '(no subject)'}`;
  return /^\s*fwd?\s*:/i.test(base) ? base : `Fwd: ${base || '(no subject)'}`;
}

// ───────────────────────────── addresses ─────────────────────────────

export interface Addr {
  name?: string;
  address: string;
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

export function isEmail(s: string): boolean {
  return EMAIL_RE.test(s);
}

export function formatAddr(a: Addr): string {
  if (!a.name) return a.address;
  const name = a.name.replace(/[\r\n"]/g, ' ').trim();
  return /[,;<>@()]/.test(name) ? `"${name}" <${a.address}>` : `${name} <${a.address}>`;
}

/**
 * Parses a user-typed recipient list ("Rose <rose@x.com>, b@y.com; c@z.org"). Throws with a calm
 * message naming the first entry that is not an address.
 */
export function parseRecipients(input: string | undefined): Addr[] {
  if (!input) return [];
  // eslint-disable-next-line no-control-regex
  if (/[\r\n\x00]/.test(input)) throw new Error('Recipients must be on one line');
  const out: Addr[] = [];
  for (const raw of input.split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(?:"?([^"<]*?)"?\s*)?<([^<>]+)>$/.exec(part);
    const address = (m ? m[2] : part).trim();
    const name = m?.[1]?.trim() || undefined;
    if (!isEmail(address)) throw new Error(`"${part}" is not an email address`);
    if (!out.some((a) => a.address.toLowerCase() === address.toLowerCase())) out.push({ name, address });
  }
  return out;
}

export function addressesIn(header: string | undefined): string[] {
  if (!header) return [];
  return (header.match(/[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+/g) ?? []).map((a) => a.toLowerCase());
}

/** Header-safe filename for downloads: keeps letters, digits and a few marks. */
export function safeFilename(name: string | undefined, fallback = 'attachment'): string {
  const clean = (name ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|]+/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}
