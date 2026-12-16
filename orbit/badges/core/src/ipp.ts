/**
 * IPP/1.1 & IPP/2.0 message codec (RFC 8010) — attribute groups, all common value tags, collections.
 * Isomorphic.
 */

export const IppOp = {
  PrintJob: 0x0002,
  ValidateJob: 0x0004,
  CreateJob: 0x0005,
  SendDocument: 0x0006,
  CancelJob: 0x0008,
  GetJobAttributes: 0x0009,
  GetJobs: 0x000a,
  GetPrinterAttributes: 0x000b,
  IdentifyPrinter: 0x003c,
} as const;

export const IppStatus = {
  successfulOk: 0x0000,
  successfulOkIgnoredOrSubstitutedAttributes: 0x0001,
  successfulOkConflictingAttributes: 0x0002,
  clientErrorBadRequest: 0x0400,
  clientErrorForbidden: 0x0401,
  clientErrorNotAuthenticated: 0x0402,
  clientErrorNotAuthorized: 0x0403,
  clientErrorNotPossible: 0x0404,
  clientErrorTimeout: 0x0405,
  clientErrorNotFound: 0x0406,
  clientErrorGone: 0x0407,
  clientErrorRequestEntityTooLarge: 0x0408,
  clientErrorDocumentFormatNotSupported: 0x040a,
  clientErrorAttributesOrValuesNotSupported: 0x040b,
  clientErrorDocumentFormatError: 0x040e,
  serverErrorInternalError: 0x0500,
  serverErrorOperationNotSupported: 0x0501,
  serverErrorServiceUnavailable: 0x0502,
  serverErrorVersionNotSupported: 0x0503,
  serverErrorDeviceError: 0x0504,
  serverErrorTemporaryError: 0x0505,
  serverErrorNotAcceptingJobs: 0x0506,
  serverErrorBusy: 0x0507,
  serverErrorJobCanceled: 0x0508,
} as const;

const STATUS_NAMES: Record<number, string> = {
  0x0000: 'successful-ok',
  0x0001: 'successful-ok-ignored-or-substituted-attributes',
  0x0002: 'successful-ok-conflicting-attributes',
  0x0400: 'client-error-bad-request',
  0x0401: 'client-error-forbidden',
  0x0402: 'client-error-not-authenticated',
  0x0403: 'client-error-not-authorized',
  0x0404: 'client-error-not-possible',
  0x0405: 'client-error-timeout',
  0x0406: 'client-error-not-found',
  0x0407: 'client-error-gone',
  0x0408: 'client-error-request-entity-too-large',
  0x040a: 'client-error-document-format-not-supported',
  0x040b: 'client-error-attributes-or-values-not-supported',
  0x040e: 'client-error-document-format-error',
  0x0500: 'server-error-internal-error',
  0x0501: 'server-error-operation-not-supported',
  0x0502: 'server-error-service-unavailable',
  0x0503: 'server-error-version-not-supported',
  0x0504: 'server-error-device-error',
  0x0505: 'server-error-temporary-error',
  0x0506: 'server-error-not-accepting-jobs',
  0x0507: 'server-error-busy',
  0x0508: 'server-error-job-canceled',
};

export function statusName(code: number): string {
  return STATUS_NAMES[code] ?? `0x${code.toString(16).padStart(4, '0')}`;
}

export function isSuccess(code: number): boolean {
  return code >= 0 && code < 0x0100;
}

export const GroupTag = {
  operation: 0x01,
  job: 0x02,
  end: 0x03,
  printer: 0x04,
  unsupported: 0x05,
  subscription: 0x06,
  eventNotification: 0x07,
  document: 0x09,
} as const;
export type GroupName = keyof typeof GroupTag;

export const ValueTag = {
  unsupported: 0x10,
  unknown: 0x12,
  noValue: 0x13,
  integer: 0x21,
  boolean: 0x22,
  enum: 0x23,
  octetString: 0x30,
  dateTime: 0x31,
  resolution: 0x32,
  rangeOfInteger: 0x33,
  begCollection: 0x34,
  textWithLanguage: 0x35,
  nameWithLanguage: 0x36,
  endCollection: 0x37,
  textWithoutLanguage: 0x41,
  nameWithoutLanguage: 0x42,
  keyword: 0x44,
  uri: 0x45,
  uriScheme: 0x46,
  charset: 0x47,
  naturalLanguage: 0x48,
  mimeMediaType: 0x49,
  memberAttrName: 0x4a,
} as const;
export type ValueTagName = Exclude<keyof typeof ValueTag, 'begCollection' | 'endCollection' | 'memberAttrName'> | 'collection';

export interface IppResolution {
  kind: 'resolution';
  x: number;
  y: number;
  /** 3 = dots per inch, 4 = dots per cm */
  units: 3 | 4;
}
export interface IppRange {
  kind: 'range';
  lower: number;
  upper: number;
}
export interface IppCollection {
  kind: 'collection';
  members: IppAttribute[];
}
export interface IppLangString {
  kind: 'lang';
  lang: string;
  value: string;
}
export type IppValue = number | boolean | string | Uint8Array | Date | IppResolution | IppRange | IppCollection | IppLangString | null;

export interface IppAttribute {
  name: string;
  tag: ValueTagName;
  values: IppValue[];
}

export interface IppGroup {
  tag: GroupName;
  attributes: IppAttribute[];
}

export interface IppMessage {
  version: [number, number];
  /** operation-id (request) or status-code (response). */
  code: number;
  requestId: number;
  groups: IppGroup[];
  /** Document data following the end-of-attributes tag. */
  data?: Uint8Array;
}

const tagNameByCode: Record<number, ValueTagName> = {};
for (const [k, v] of Object.entries(ValueTag)) {
  if (k === 'begCollection') tagNameByCode[v] = 'collection';
  else if (k !== 'endCollection' && k !== 'memberAttrName') tagNameByCode[v] = k as ValueTagName;
}
const groupNameByCode: Record<number, GroupName> = {};
for (const [k, v] of Object.entries(GroupTag)) groupNameByCode[v] = k as GroupName;

// ---------------------------------------------------------------------------------------------
// Attribute builders

export const attr = {
  integer: (name: string, ...v: number[]): IppAttribute => ({ name, tag: 'integer', values: v }),
  enum: (name: string, ...v: number[]): IppAttribute => ({ name, tag: 'enum', values: v }),
  boolean: (name: string, ...v: boolean[]): IppAttribute => ({ name, tag: 'boolean', values: v }),
  keyword: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'keyword', values: v }),
  uri: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'uri', values: v }),
  uriScheme: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'uriScheme', values: v }),
  charset: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'charset', values: v }),
  naturalLanguage: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'naturalLanguage', values: v }),
  mimeMediaType: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'mimeMediaType', values: v }),
  text: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'textWithoutLanguage', values: v }),
  name: (name: string, ...v: string[]): IppAttribute => ({ name, tag: 'nameWithoutLanguage', values: v }),
  octetString: (name: string, ...v: (Uint8Array | string)[]): IppAttribute => ({ name, tag: 'octetString', values: v }),
  dateTime: (name: string, ...v: Date[]): IppAttribute => ({ name, tag: 'dateTime', values: v }),
  resolution: (name: string, ...v: [number, number, (3 | 4)?][]): IppAttribute => ({
    name,
    tag: 'resolution',
    values: v.map(([x, y, units]) => ({ kind: 'resolution', x, y, units: units ?? 3 })),
  }),
  range: (name: string, ...v: [number, number][]): IppAttribute => ({
    name,
    tag: 'rangeOfInteger',
    values: v.map(([lower, upper]) => ({ kind: 'range', lower, upper })),
  }),
  collection: (name: string, ...v: IppAttribute[][]): IppAttribute => ({
    name,
    tag: 'collection',
    values: v.map((members) => ({ kind: 'collection', members })),
  }),
  noValue: (name: string): IppAttribute => ({ name, tag: 'noValue', values: [null] }),
  unknown: (name: string): IppAttribute => ({ name, tag: 'unknown', values: [null] }),
  unsupported: (name: string): IppAttribute => ({ name, tag: 'unsupported', values: [null] }),
};

// ---------------------------------------------------------------------------------------------
// Encoding

class Writer {
  private buf = new Uint8Array(1024);
  len = 0;
  private ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let s = this.buf.length * 2;
    while (s < this.len + n) s *= 2;
    const nb = new Uint8Array(s);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  }
  u8(v: number) {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }
  u16(v: number) {
    this.ensure(2);
    this.buf[this.len++] = (v >> 8) & 0xff;
    this.buf[this.len++] = v & 0xff;
  }
  i32(v: number) {
    this.ensure(4);
    const x = v | 0;
    this.buf[this.len++] = (x >>> 24) & 0xff;
    this.buf[this.len++] = (x >>> 16) & 0xff;
    this.buf[this.len++] = (x >>> 8) & 0xff;
    this.buf[this.len++] = x & 0xff;
  }
  bytes(b: Uint8Array) {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  result() {
    return this.buf.slice(0, this.len);
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function writeNameValue(w: Writer, tag: number, name: string, value: Uint8Array) {
  const nb = enc.encode(name);
  if (nb.length > 0xffff || value.length > 0xffff) throw new RangeError(`IPP attribute "${name}" too long`);
  w.u8(tag);
  w.u16(nb.length);
  w.bytes(nb);
  w.u16(value.length);
  w.bytes(value);
}

function encodeDate(d: Date): Uint8Array {
  // RFC 2579 DateAndTime, 11 bytes, UTC
  const b = new Uint8Array(11);
  const y = d.getUTCFullYear();
  b[0] = (y >> 8) & 0xff;
  b[1] = y & 0xff;
  b[2] = d.getUTCMonth() + 1;
  b[3] = d.getUTCDate();
  b[4] = d.getUTCHours();
  b[5] = d.getUTCMinutes();
  b[6] = d.getUTCSeconds();
  b[7] = Math.floor(d.getUTCMilliseconds() / 100);
  b[8] = 0x2b; // '+'
  b[9] = 0;
  b[10] = 0;
  return b;
}

function decodeDate(b: Uint8Array): Date {
  const y = (b[0]! << 8) | b[1]!;
  const ms = Date.UTC(y, b[2]! - 1, b[3]!, b[4]!, b[5]!, b[6]!, b[7]! * 100);
  const sign = b[8] === 0x2d ? -1 : 1;
  const offMin = sign * (b[9]! * 60 + b[10]!);
  return new Date(ms - offMin * 60000);
}

function i32bytes(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v | 0);
  return b;
}

function encodeValue(tag: ValueTagName, v: IppValue, attrName: string): Uint8Array {
  switch (tag) {
    case 'integer':
    case 'enum':
      return i32bytes(Number(v));
    case 'boolean':
      return new Uint8Array([v ? 1 : 0]);
    case 'dateTime':
      return encodeDate(v instanceof Date ? v : new Date(String(v)));
    case 'resolution': {
      const r = v as IppResolution;
      const b = new Uint8Array(9);
      const dv = new DataView(b.buffer);
      dv.setInt32(0, r.x);
      dv.setInt32(4, r.y);
      b[8] = r.units ?? 3;
      return b;
    }
    case 'rangeOfInteger': {
      const r = v as IppRange;
      const b = new Uint8Array(8);
      const dv = new DataView(b.buffer);
      dv.setInt32(0, r.lower);
      dv.setInt32(4, r.upper);
      return b;
    }
    case 'textWithLanguage':
    case 'nameWithLanguage': {
      const l = typeof v === 'string' ? { lang: 'en', value: v } : (v as IppLangString);
      const lb = enc.encode(l.lang);
      const vb = enc.encode(l.value);
      const b = new Uint8Array(4 + lb.length + vb.length);
      const dv = new DataView(b.buffer);
      dv.setUint16(0, lb.length);
      b.set(lb, 2);
      dv.setUint16(2 + lb.length, vb.length);
      b.set(vb, 4 + lb.length);
      return b;
    }
    case 'octetString':
      return v instanceof Uint8Array ? v : enc.encode(String(v ?? ''));
    case 'noValue':
    case 'unknown':
    case 'unsupported':
      return new Uint8Array(0);
    case 'collection':
      throw new Error(`internal: collection value for ${attrName}`);
    default:
      if (typeof v === 'object' && v && 'kind' in v && v.kind === 'lang') return enc.encode(v.value);
      return enc.encode(String(v ?? ''));
  }
}

function writeAttribute(w: Writer, a: IppAttribute, nameOverride?: string) {
  if (a.values.length === 0) throw new Error(`IPP attribute "${a.name}" has no values`);
  a.values.forEach((v, i) => {
    const name = i === 0 ? (nameOverride ?? a.name) : '';
    if (a.tag === 'collection') {
      const c = v as IppCollection;
      writeNameValue(w, ValueTag.begCollection, name, new Uint8Array(0));
      for (const m of c.members) {
        writeNameValue(w, ValueTag.memberAttrName, '', enc.encode(m.name));
        writeAttribute(w, m, '');
      }
      writeNameValue(w, ValueTag.endCollection, '', new Uint8Array(0));
    } else {
      const code = ValueTag[a.tag as keyof typeof ValueTag];
      if (code === undefined) throw new Error(`unknown IPP tag ${a.tag}`);
      writeNameValue(w, code, name, encodeValue(a.tag, v, a.name));
    }
  });
}

export function encodeIpp(msg: IppMessage): Uint8Array {
  const w = new Writer();
  w.u8(msg.version[0]);
  w.u8(msg.version[1]);
  w.u16(msg.code);
  w.i32(msg.requestId);
  for (const g of msg.groups) {
    w.u8(GroupTag[g.tag]);
    for (const a of g.attributes) writeAttribute(w, a);
  }
  w.u8(GroupTag.end);
  const head = w.result();
  if (!msg.data || msg.data.length === 0) return head;
  const out = new Uint8Array(head.length + msg.data.length);
  out.set(head);
  out.set(msg.data, head.length);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Decoding

export class IppParseError extends Error {}

interface RawAttr {
  tag: number;
  name: string;
  value: Uint8Array;
}

export function decodeIpp(bytes: Uint8Array): IppMessage {
  if (bytes.length < 9) throw new IppParseError('IPP message too short');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version: [number, number] = [bytes[0]!, bytes[1]!];
  const code = dv.getUint16(2);
  const requestId = dv.getInt32(4);
  let off = 8;
  const groups: IppGroup[] = [];
  let group: IppGroup | null = null;

  const readRaw = (): RawAttr => {
    if (off + 3 > bytes.length) throw new IppParseError('truncated attribute');
    const tag = bytes[off]!;
    const nl = dv.getUint16(off + 1);
    off += 3;
    if (off + nl + 2 > bytes.length) throw new IppParseError('truncated attribute name');
    const name = dec.decode(bytes.subarray(off, off + nl));
    off += nl;
    const vl = dv.getUint16(off);
    off += 2;
    if (off + vl > bytes.length) throw new IppParseError(`truncated value for "${name}"`);
    const value = bytes.subarray(off, off + vl);
    off += vl;
    return { tag, name, value };
  };

  const decodeScalar = (tag: number, v: Uint8Array): { tagName: ValueTagName; value: IppValue } => {
    const vdv = new DataView(v.buffer, v.byteOffset, v.byteLength);
    const tagName = tagNameByCode[tag] ?? ('octetString' as ValueTagName);
    switch (tag) {
      case ValueTag.integer:
      case ValueTag.enum:
        if (v.length !== 4) throw new IppParseError('integer must be 4 bytes');
        return { tagName, value: vdv.getInt32(0) };
      case ValueTag.boolean:
        return { tagName, value: v[0] !== 0 };
      case ValueTag.dateTime:
        if (v.length !== 11) throw new IppParseError('dateTime must be 11 bytes');
        return { tagName, value: decodeDate(v) };
      case ValueTag.resolution:
        if (v.length !== 9) throw new IppParseError('resolution must be 9 bytes');
        return { tagName, value: { kind: 'resolution', x: vdv.getInt32(0), y: vdv.getInt32(4), units: v[8] as 3 | 4 } };
      case ValueTag.rangeOfInteger:
        if (v.length !== 8) throw new IppParseError('rangeOfInteger must be 8 bytes');
        return { tagName, value: { kind: 'range', lower: vdv.getInt32(0), upper: vdv.getInt32(4) } };
      case ValueTag.textWithLanguage:
      case ValueTag.nameWithLanguage: {
        const ll = vdv.getUint16(0);
        const lang = dec.decode(v.subarray(2, 2 + ll));
        const vl = vdv.getUint16(2 + ll);
        return { tagName, value: { kind: 'lang', lang, value: dec.decode(v.subarray(4 + ll, 4 + ll + vl)) } };
      }
      case ValueTag.octetString:
        return { tagName, value: v.slice() };
      case ValueTag.noValue:
      case ValueTag.unknown:
      case ValueTag.unsupported:
        return { tagName, value: null };
      default:
        if (tag >= 0x40 && tag <= 0x5f) return { tagName: tagNameByCode[tag] ?? 'keyword', value: dec.decode(v) };
        // unknown out-of-band or binary tag: keep the bytes
        return { tagName: 'octetString', value: v.slice() };
    }
  };

  // Reads collection members after a begCollection has been consumed.
  const readCollection = (): IppCollection => {
    const members: IppAttribute[] = [];
    let current: IppAttribute | null = null;
    for (;;) {
      if (off >= bytes.length) throw new IppParseError('unterminated collection');
      const r = readRaw();
      if (r.tag === ValueTag.endCollection) return { kind: 'collection', members };
      if (r.tag === ValueTag.memberAttrName) {
        current = { name: dec.decode(r.value), tag: 'noValue', values: [] };
        members.push(current);
        continue;
      }
      if (!current) throw new IppParseError('collection value without memberAttrName');
      if (r.tag === ValueTag.begCollection) {
        current.tag = 'collection';
        current.values.push(readCollection());
        continue;
      }
      const { tagName, value } = decodeScalar(r.tag, r.value);
      if (current.values.length === 0) current.tag = tagName;
      current.values.push(value);
    }
  };

  let last: IppAttribute | null = null;
  for (;;) {
    if (off >= bytes.length) throw new IppParseError('missing end-of-attributes tag');
    const t = bytes[off]!;
    if (t <= 0x0f) {
      off++;
      if (t === GroupTag.end) break;
      group = { tag: groupNameByCode[t] ?? 'operation', attributes: [] };
      groups.push(group);
      last = null;
      continue;
    }
    if (!group) throw new IppParseError('attribute before any group tag');
    const r = readRaw();
    let tagName: ValueTagName;
    let value: IppValue;
    if (r.tag === ValueTag.begCollection) {
      tagName = 'collection';
      value = readCollection();
    } else {
      ({ tagName, value } = decodeScalar(r.tag, r.value));
    }
    if (r.name === '') {
      if (!last) throw new IppParseError('additional value without attribute');
      last.values.push(value);
    } else {
      last = { name: r.name, tag: tagName, values: [value] };
      group.attributes.push(last);
    }
  }
  const data = off < bytes.length ? bytes.subarray(off) : undefined;
  return { version, code, requestId, groups, data };
}

// ---------------------------------------------------------------------------------------------
// Convenience accessors

/** Plain JS view of a value: collections become objects, resolutions/ranges stay tagged objects. */
export type SimpleValue = number | boolean | string | Date | Uint8Array | IppResolution | IppRange | null | SimpleObject;
export interface SimpleObject {
  [k: string]: SimpleValue | SimpleValue[];
}

export function simplifyValue(v: IppValue): SimpleValue {
  if (v && typeof v === 'object' && 'kind' in v) {
    if (v.kind === 'collection') return simplifyAttributes(v.members);
    if (v.kind === 'lang') return v.value;
  }
  return v as SimpleValue;
}

/** Map attributes to {name: value} (single value) or {name: value[]} (multiple values). */
export function simplifyAttributes(attrs: IppAttribute[]): SimpleObject {
  const o: SimpleObject = {};
  for (const a of attrs) {
    const vals = a.values.map(simplifyValue);
    o[a.name] = vals.length === 1 ? vals[0]! : vals;
  }
  return o;
}

export function findGroup(msg: IppMessage, tag: GroupName): IppGroup | undefined {
  return msg.groups.find((g) => g.tag === tag);
}

export function findAttr(msg: IppMessage, name: string, tag?: GroupName): IppAttribute | undefined {
  for (const g of msg.groups) {
    if (tag && g.tag !== tag) continue;
    const a = g.attributes.find((x) => x.name === name);
    if (a) return a;
  }
  return undefined;
}

/** All values of an attribute as an array (empty if absent). */
export function attrValues<T extends IppValue = IppValue>(msg: IppMessage, name: string, tag?: GroupName): T[] {
  return (findAttr(msg, name, tag)?.values ?? []) as T[];
}

export function memberValue(c: IppCollection, name: string): IppValue | undefined {
  return c.members.find((m) => m.name === name)?.values[0];
}
