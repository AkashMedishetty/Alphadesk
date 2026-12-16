/**
 * Decoder / inspector for the Pantum BP2300-series "PL" stream. Used by tests (round trips and
 * comparisons with captures of the official driver) and for debugging captured USB traffic.
 * Isomorphic.
 */

import { decodeJbigStripes, type PackedBitmap, createPacked } from './jbig.ts';

export interface PantumRecord {
  offset: number;
  cmd: number;
  payload: Uint8Array;
  /** for band records (0x1A): the JBIG data that follows the record */
  data?: Uint8Array;
}

export interface DecodedPage {
  paperCode: number;
  mediaTypeCode: number;
  heavyMedia: number;
  copies: number;
  pageNumber: number;
  /** custom-size record (0x13): [pageWpx, pageHpx, width, height] or zeros */
  customSize: [number, number, number, number];
  /** dot-counter record (0x19) decoded to floor(black/1000) */
  dotCount: number;
  width: number;
  height: number;
  bitmap?: PackedBitmap;
}

export interface DecodedJob {
  pjl: string[];
  jobTime?: string;
  jobOwner?: string;
  density?: number;
  records: PantumRecord[];
  pages: DecodedPage[];
  /** bytes that were neither records nor the known 0x00 0x00 separators */
  unknownBytes: number;
  trailer: string;
}

const td = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]!);
  return s;
};

const rd16 = (p: Uint8Array, o: number) => p[o]! | (p[o + 1]! << 8);
const rd32 = (p: Uint8Array, o: number) => (p[o]! | (p[o + 1]! << 8) | (p[o + 2]! << 16) | (p[o + 3]! << 24)) >>> 0;

function findAscii(d: Uint8Array, needle: string, from = 0): number {
  outer: for (let i = from; i <= d.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (d[i + j] !== needle.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

/** Splits the stream into PJL header, records and trailer. Throws on a malformed record. */
export function parsePantumStream(d: Uint8Array): { pjl: string[]; records: PantumRecord[]; unknownBytes: number; trailer: string } {
  const enter = '@PJL ENTER LANGUAGE=PL\r\n';
  const e = findAscii(d, enter);
  if (e < 0) throw new Error('not a Pantum PL stream (no ENTER LANGUAGE=PL)');
  const start = e + enter.length;
  const pjl = td(d.subarray(0, start)).split('\r\n').filter((l) => l.length > 0);
  const records: PantumRecord[] = [];
  let i = start;
  let unknownBytes = 0;
  let end = d.length;
  while (i < end) {
    const b = d[i]!;
    if (b === 0x1b) {
      end = i; // UEL: trailer starts
      break;
    }
    if (b === 0x00) {
      i++;
      continue;
    }
    if (b !== 0x0b) {
      unknownBytes++;
      i++;
      continue;
    }
    const len = d[i + 1]!;
    if (len < 4 || i + len > d.length) throw new Error(`bad record length at ${i}`);
    let sum = 0;
    for (let k = 0; k < len; k++) sum += d[i + k]!;
    if ((sum & 0xff) !== 0) throw new Error(`bad record checksum at ${i}`);
    const rec: PantumRecord = { offset: i, cmd: d[i + 2]!, payload: d.subarray(i + 3, i + len - 1) };
    i += len;
    if (rec.cmd === 0x1a) {
      const n = rd32(rec.payload, 20);
      rec.data = d.subarray(i, i + n);
      i += n;
    }
    records.push(rec);
  }
  return { pjl, records, unknownBytes, trailer: td(d.subarray(end)) };
}

/** Parses and (optionally) decodes every page bitmap. */
export function decodePantumJob(d: Uint8Array, opts: { bitmaps?: boolean } = {}): DecodedJob {
  const wantBitmaps = opts.bitmaps ?? true;
  const { pjl, records, unknownBytes, trailer } = parsePantumStream(d);
  const job: DecodedJob = { pjl, records, pages: [], unknownBytes, trailer };
  for (const l of pjl) {
    const m = /^@PJL (JOBTIME|JOBOWNER)=(.*)$/.exec(l);
    if (m) {
      if (m[1] === 'JOBTIME') job.jobTime = m[2];
      else job.jobOwner = m[2];
    }
  }
  let page: DecodedPage | null = null;
  for (const r of records) {
    const p = r.payload;
    switch (r.cmd) {
      case 0x15:
        job.density = p[0];
        break;
      case 0x12:
        page = {
          paperCode: p[0]!,
          mediaTypeCode: p[1]!,
          heavyMedia: p[4]!,
          copies: rd16(p, 6),
          pageNumber: rd16(p, 12),
          customSize: [0, 0, 0, 0],
          dotCount: 0,
          width: 0,
          height: 0,
        };
        job.pages.push(page);
        break;
      case 0x13:
        if (page) page.customSize = [rd16(p, 0), rd16(p, 2), rd16(p, 4), rd16(p, 6)];
        break;
      case 0x19:
        if (page) page.dotCount = p[0]! + p[1]! * 64 + p[2]! * 4096;
        break;
      case 0x0c:
        if (page) {
          page.width = rd16(p, 2);
          page.height = rd16(p, 4);
          if (wantBitmaps) page.bitmap = createPacked(page.width, page.height);
        }
        break;
      case 0x1a: {
        if (!page || !wantBitmaps || !page.bitmap) break;
        const w = rd32(p, 4);
        const h = rd32(p, 8);
        const y0 = rd32(p, 32);
        const options = p[19]!;
        const band = decodeJbigStripes(r.data!, w, h, {
          twoLine: (options & 0x40) !== 0,
          typicalPrediction: (options & 0x08) !== 0,
          stripeRows: rd32(p, 12),
        });
        const bm = page.bitmap;
        if (w !== page.width) throw new Error('band width differs from page width');
        bm.data.set(band.data.subarray(0, Math.min(h, bm.height - y0) * bm.stride), y0 * bm.stride);
        break;
      }
    }
  }
  return job;
}
