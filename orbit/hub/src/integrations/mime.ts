/**
 * Minimal RFC 2822 / MIME helpers for Gmail: building a UTF-8 text/plain message, base64url,
 * RFC 2047 encoded-word headers, and extracting a plain-text body from a Gmail message payload.
 */
import { isRecord, str } from './http.ts';

export function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(input: string): string {
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

/** Strips CR/LF so user-supplied values cannot inject extra headers. */
function oneLine(v: string): string {
  return v.replace(/[\r\n]+/g, ' ').trim();
}

/** RFC 2047 encoded-word (B) for non-ASCII header values; ASCII passes through. */
export function encodeHeader(value: string): string {
  const v = oneLine(value);
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  // Split into chunks so each encoded-word stays well under 75 chars, on code-point boundaries.
  const words: string[] = [];
  let chunk = '';
  for (const ch of v) {
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

function wrap76(b64: string): string {
  return b64.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

export interface MailInput {
  to: string;
  subject: string;
  body: string;
  from?: string;
  inReplyTo?: string;
  date?: Date;
}

/** Builds an RFC 2822 message (CRLF line endings, UTF-8 body as base64). */
export function buildRfc2822(m: MailInput): string {
  const to = oneLine(m.to);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to.replace(/^.*<([^>]+)>$/, '$1'))) {
    throw new Error(`"${m.to}" is not a valid email address`);
  }
  const headers = [
    ...(m.from ? [`From: ${oneLine(m.from)}`] : []),
    `To: ${to}`,
    `Subject: ${encodeHeader(m.subject || '(no subject)')}`,
    ...(m.date ? [`Date: ${m.date.toUTCString().replace('GMT', '+0000')}`] : []),
    ...(m.inReplyTo ? [`In-Reply-To: ${oneLine(m.inReplyTo)}`, `References: ${oneLine(m.inReplyTo)}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ];
  const normalized = m.body.replace(/\r?\n/g, '\r\n');
  return `${headers.join('\r\n')}\r\n\r\n${wrap76(Buffer.from(normalized, 'utf8').toString('base64'))}\r\n`;
}

export function header(payload: unknown, name: string): string | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.headers)) return undefined;
  const lower = name.toLowerCase();
  for (const h of payload.headers) {
    if (isRecord(h) && typeof h.name === 'string' && h.name.toLowerCase() === lower) return str(h.value);
  }
  return undefined;
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Finds the first text/plain part (falls back to stripped text/html) in a Gmail `format=full` payload. */
export function extractPlainText(payload: unknown): string | undefined {
  let html: string | undefined;
  const walk = (part: unknown): string | undefined => {
    if (!isRecord(part)) return undefined;
    const mime = str(part.mimeType) ?? '';
    const data = isRecord(part.body) ? str(part.body.data) : undefined;
    if (data && mime.startsWith('text/plain')) return fromBase64url(data);
    if (data && mime.startsWith('text/html') && html === undefined) html = fromBase64url(data);
    if (Array.isArray(part.parts)) {
      for (const p of part.parts) {
        const found = walk(p);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  const plain = walk(payload);
  if (plain !== undefined) return plain.trim();
  return html !== undefined ? stripHtml(html) : undefined;
}
