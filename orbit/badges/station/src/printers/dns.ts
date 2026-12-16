/**
 * Minimal DNS message codec for mDNS service discovery (RFC 1035 / 6762 / 6763):
 * header, questions, and PTR / SRV / TXT / A / AAAA records (others kept as raw bytes).
 * Decoding follows name-compression pointers; encoding writes uncompressed names.
 */

export const RR = { A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, ANY: 255 } as const;
export const CLASS_IN = 1;

export interface DnsQuestion {
  name: string;
  type: number;
  /** mDNS "QU" bit (unicast response requested). */
  unicastResponse?: boolean;
}

export type DnsRecordData =
  | { type: 'PTR'; target: string }
  | { type: 'SRV'; priority: number; weight: number; port: number; target: string }
  | { type: 'TXT'; entries: string[] }
  | { type: 'A'; address: string }
  | { type: 'AAAA'; address: string }
  | { type: 'RAW'; bytes: Uint8Array };

export interface DnsRecord {
  name: string;
  /** Numeric RR type. */
  rrtype: number;
  ttl: number;
  /** mDNS cache-flush bit. */
  cacheFlush?: boolean;
  data: DnsRecordData;
}

export interface DnsMessage {
  id: number;
  /** Raw flags word (QR bit 0x8000 = response; 0x0400 = authoritative). */
  flags: number;
  questions: DnsQuestion[];
  answers: DnsRecord[];
  authorities: DnsRecord[];
  additionals: DnsRecord[];
}

export class DnsParseError extends Error {}

// ---------------------------------------------------------------------------------------------
// Encoding

function encodeName(name: string): number[] {
  const out: number[] = [];
  const trimmed = name.replace(/\.$/, '');
  if (trimmed) {
    for (const label of trimmed.split('.')) {
      const b = Buffer.from(label, 'utf8');
      if (b.length === 0 || b.length > 63) throw new Error(`invalid DNS label in ${name}`);
      out.push(b.length, ...b);
    }
  }
  out.push(0);
  return out;
}

function u16(n: number): number[] {
  return [(n >> 8) & 0xff, n & 0xff];
}
function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function encodeRData(d: DnsRecordData): number[] {
  switch (d.type) {
    case 'PTR':
      return encodeName(d.target);
    case 'SRV':
      return [...u16(d.priority), ...u16(d.weight), ...u16(d.port), ...encodeName(d.target)];
    case 'TXT': {
      const out: number[] = [];
      for (const e of d.entries.length ? d.entries : ['']) {
        const b = Buffer.from(e, 'utf8');
        if (b.length > 255) throw new Error('TXT entry too long');
        out.push(b.length, ...b);
      }
      return out;
    }
    case 'A':
      return d.address.split('.').map((x) => Number(x) & 0xff);
    case 'AAAA': {
      const parts = expandIpv6(d.address);
      return parts.flatMap((p) => u16(p));
    }
    case 'RAW':
      return [...d.bytes];
  }
}

function expandIpv6(addr: string): number[] {
  const [head, tail] = addr.split('::');
  const h = head ? head.split(':').map((x) => parseInt(x, 16)) : [];
  const t = tail !== undefined && tail ? tail.split(':').map((x) => parseInt(x, 16)) : [];
  const fill = tail !== undefined ? new Array(8 - h.length - t.length).fill(0) : [];
  return [...h, ...fill, ...t];
}

const TYPE_NUM: Record<DnsRecordData['type'], number> = { PTR: 12, SRV: 33, TXT: 16, A: 1, AAAA: 28, RAW: 0 };

export function encodeDns(m: Partial<DnsMessage> & { questions?: DnsQuestion[] }): Uint8Array {
  const q = m.questions ?? [];
  const an = m.answers ?? [];
  const ns = m.authorities ?? [];
  const ar = m.additionals ?? [];
  const out: number[] = [...u16(m.id ?? 0), ...u16(m.flags ?? 0), ...u16(q.length), ...u16(an.length), ...u16(ns.length), ...u16(ar.length)];
  for (const x of q) out.push(...encodeName(x.name), ...u16(x.type), ...u16(CLASS_IN | (x.unicastResponse ? 0x8000 : 0)));
  for (const r of [...an, ...ns, ...ar]) {
    const rdata = encodeRData(r.data);
    const type = r.data.type === 'RAW' ? r.rrtype : TYPE_NUM[r.data.type];
    out.push(...encodeName(r.name), ...u16(type), ...u16(CLASS_IN | (r.cacheFlush ? 0x8000 : 0)), ...u32(r.ttl), ...u16(rdata.length), ...rdata);
  }
  return Uint8Array.from(out);
}

/** A standard mDNS query (id 0, no flags) for the given PTR service types. */
export function buildQuery(serviceTypes: string[], unicastResponse = true): Uint8Array {
  return encodeDns({ id: 0, flags: 0, questions: serviceTypes.map((name) => ({ name, type: RR.PTR, unicastResponse })) });
}

// ---------------------------------------------------------------------------------------------
// Decoding

function readName(buf: Uint8Array, start: number): { name: string; next: number } {
  const labels: string[] = [];
  let pos = start;
  let next = -1;
  let jumps = 0;
  for (;;) {
    if (pos >= buf.length) throw new DnsParseError('name runs past end of message');
    const len = buf[pos]!;
    if (len === 0) {
      pos++;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new DnsParseError('truncated compression pointer');
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1]!;
      if (next < 0) next = pos + 2;
      if (++jumps > 64 || ptr >= buf.length) throw new DnsParseError('bad compression pointer');
      pos = ptr;
      continue;
    }
    if ((len & 0xc0) !== 0) throw new DnsParseError('unsupported label type');
    if (pos + 1 + len > buf.length) throw new DnsParseError('label runs past end of message');
    labels.push(Buffer.from(buf.subarray(pos + 1, pos + 1 + len)).toString('utf8'));
    pos += 1 + len;
    if (labels.length > 128) throw new DnsParseError('name too long');
  }
  return { name: labels.join('.'), next: next >= 0 ? next : pos };
}

function rd16(buf: Uint8Array, p: number): number {
  if (p + 2 > buf.length) throw new DnsParseError('truncated message');
  return (buf[p]! << 8) | buf[p + 1]!;
}
function rd32(buf: Uint8Array, p: number): number {
  return rd16(buf, p) * 65536 + rd16(buf, p + 2);
}

function decodeRData(buf: Uint8Array, type: number, start: number, len: number): DnsRecordData {
  const end = start + len;
  switch (type) {
    case RR.PTR:
      return { type: 'PTR', target: readName(buf, start).name };
    case RR.SRV:
      return { type: 'SRV', priority: rd16(buf, start), weight: rd16(buf, start + 2), port: rd16(buf, start + 4), target: readName(buf, start + 6).name };
    case RR.TXT: {
      const entries: string[] = [];
      let p = start;
      while (p < end) {
        const l = buf[p]!;
        if (p + 1 + l > end) throw new DnsParseError('TXT entry runs past record');
        if (l > 0) entries.push(Buffer.from(buf.subarray(p + 1, p + 1 + l)).toString('utf8'));
        p += 1 + l;
      }
      return { type: 'TXT', entries };
    }
    case RR.A:
      if (len !== 4) throw new DnsParseError('bad A record');
      return { type: 'A', address: Array.from(buf.subarray(start, end)).join('.') };
    case RR.AAAA: {
      if (len !== 16) throw new DnsParseError('bad AAAA record');
      const parts: string[] = [];
      for (let i = 0; i < 8; i++) parts.push(rd16(buf, start + i * 2).toString(16));
      return { type: 'AAAA', address: parts.join(':') };
    }
    default:
      return { type: 'RAW', bytes: buf.slice(start, end) };
  }
}

export function decodeDns(input: Uint8Array): DnsMessage {
  const buf = input;
  if (buf.length < 12) throw new DnsParseError('message shorter than header');
  const id = rd16(buf, 0);
  const flags = rd16(buf, 2);
  const counts = [rd16(buf, 4), rd16(buf, 6), rd16(buf, 8), rd16(buf, 10)];
  let p = 12;
  const questions: DnsQuestion[] = [];
  for (let i = 0; i < counts[0]!; i++) {
    const { name, next } = readName(buf, p);
    const type = rd16(buf, next);
    const cls = rd16(buf, next + 2);
    questions.push({ name, type, unicastResponse: (cls & 0x8000) !== 0 });
    p = next + 4;
  }
  const readRecords = (n: number): DnsRecord[] => {
    const out: DnsRecord[] = [];
    for (let i = 0; i < n; i++) {
      const { name, next } = readName(buf, p);
      const rrtype = rd16(buf, next);
      const cls = rd16(buf, next + 2);
      const ttl = rd32(buf, next + 4);
      const len = rd16(buf, next + 8);
      const start = next + 10;
      if (start + len > buf.length) throw new DnsParseError('record runs past end of message');
      out.push({ name, rrtype, ttl, cacheFlush: (cls & 0x8000) !== 0, data: decodeRData(buf, rrtype, start, len) });
      p = start + len;
    }
    return out;
  };
  const answers = readRecords(counts[1]!);
  const authorities = readRecords(counts[2]!);
  const additionals = readRecords(counts[3]!);
  return { id, flags, questions, answers, authorities, additionals };
}

/** TXT entries → key/value map (keys lower-cased, RFC 6763 §6). */
export function txtToMap(entries: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of entries) {
    const i = e.indexOf('=');
    const k = (i < 0 ? e : e.slice(0, i)).toLowerCase();
    if (!k || k in out) continue;
    out[k] = i < 0 ? '' : e.slice(i + 1);
  }
  return out;
}
