/**
 * RFC 4180 CSV parser (quotes, escaped quotes, CRLF/LF/CR, BOM, `,` `;` or tab delimiter autodetect)
 * and attendee column mapping with header guessing. Isomorphic.
 */
import type { Attendee } from './render.ts';

export interface CsvParseOptions {
  /** Force a delimiter; autodetected from the first line otherwise. */
  delimiter?: ',' | ';' | '\t' | '|';
  /** Drop rows where every cell is empty (default true). */
  skipEmptyRows?: boolean;
  /** Trim whitespace around unquoted cells (default true). */
  trim?: boolean;
}

export interface CsvParseResult {
  rows: string[][];
  delimiter: string;
  /** Problems found (unterminated quote, ragged rows…). Parsing is lenient. */
  warnings: string[];
}

/** Guess the delimiter by counting candidates outside quotes in the first non-empty line. */
export function detectDelimiter(text: string): ',' | ';' | '\t' | '|' {
  const cands = [',', ';', '\t', '|'] as const;
  const counts = new Map<string, number>(cands.map((c) => [c, 0]));
  let inQ = false;
  let seen = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') inQ = !inQ;
    else if (!inQ && (ch === '\n' || ch === '\r')) {
      if (seen) break;
      continue;
    } else if (!inQ && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
    if (ch.trim()) seen = true;
  }
  let best: (typeof cands)[number] = ',';
  for (const c of cands) if (counts.get(c)! > counts.get(best)!) best = c;
  return best;
}

export function parseCsv(input: string, o: CsvParseOptions = {}): CsvParseResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = o.delimiter ?? detectDelimiter(text);
  const trim = o.trim ?? true;
  const warnings: string[] = [];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false; // currently inside quotes
  let wasQuoted = false; // the current cell started with a quote
  let i = 0;
  const n = text.length;
  let line = 1;
  const endCell = () => {
    row.push(wasQuoted || !trim ? cell : cell.trim());
    cell = '';
    wasQuoted = false;
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  while (i < n) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      if (ch === '\n') line++;
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      if (cell.trim() === '') {
        // opening quote (allow leading spaces before it)
        cell = '';
        quoted = true;
        wasQuoted = true;
      } else {
        cell += ch; // stray quote inside unquoted cell: keep literally
      }
      i++;
      continue;
    }
    if (ch === delim) {
      endCell();
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRow();
      line++;
      if (ch === '\r' && text[i + 1] === '\n') i += 2;
      else i++;
      continue;
    }
    if (wasQuoted) {
      // characters after a closing quote: tolerate spaces, keep others
      if (ch.trim()) cell += ch;
      i++;
      continue;
    }
    cell += ch;
    i++;
  }
  if (quoted) warnings.push(`unterminated quoted field starting before line ${line}`);
  if (cell !== '' || row.length > 0 || wasQuoted) endRow();
  const skip = o.skipEmptyRows ?? true;
  const out = skip ? rows.filter((r) => r.some((c) => c !== '')) : rows;
  if (out.length > 1) {
    const w = out[0]!.length;
    const ragged = out.filter((r) => r.length !== w).length;
    if (ragged) warnings.push(`${ragged} row(s) have a different number of columns than the header (${w})`);
  }
  return { rows: out, delimiter: delim, warnings };
}

// ---------------------------------------------------------------------------------------------
// Column mapping

export type AttendeeField = 'code' | 'first' | 'last' | 'fullName' | 'company' | 'title' | 'category' | 'email' | 'phone';

/** field → column index */
export type ColumnMapping = Partial<Record<AttendeeField, number>>;

const norm = (h: string) =>
  h
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const PATTERNS: Record<AttendeeField, RegExp[]> = {
  first: [/^(first|given|fore) ?name$/, /^first$/, /^fname$/, /^given$/, /^vorname$/, /^prenom$/, /^nombre$/, /^first name s$/],
  last: [/^(last|family|sur) ?name$/, /^surname$/, /^last$/, /^lname$/, /^nachname$/, /^nom$/, /^apellidos?$/],
  fullName: [/^(full ?)?name$/, /^attendee( name)?$/, /^(delegate|participant|guest|visitor|registrant) name$/, /^name on badge$/, /^badge name$/, /^contact( name)?$/],
  company: [/^company( name)?$/, /^organi[sz]ation( name)?$/, /^org$/, /^employer$/, /^firm$/, /^institution$/, /^business( name)?$/, /^affiliation$/, /^brand$/, /^exhibitor$/],
  title: [/^(job )?title$/, /^designation$/, /^position$/, /^role$/, /^job( role)?$/, /^occupation$/],
  category: [/^category$/, /^ticket( type| class| category)?$/, /^(attendee|delegate|registration|badge|pass) ?(type|category|class)$/, /^type$/, /^pass$/, /^tier$/, /^access( level)?$/],
  email: [/^e ?mail( address)?$/, /^email id$/, /^mail$/],
  phone: [/^(phone|mobile|cell|telephone|tel|contact)( (no|number|num))?$/, /^whatsapp( (no|number))?$/, /^mobile no$/],
  code: [/^(id|code|uid|uuid)$/, /^(registration|reg|ticket|order|attendee|badge|booking|confirmation|barcode|qr|delegate)( (id|no|number|num|code|ref))?$/, /^(registration|reg|ticket|badge|booking|attendee) ?(id|no|number|code)$/, /^ref(erence)?( (no|number|id))?$/],
};
// Category/code generic words like "ticket" alone collide; order matters for ties.
const FIELD_ORDER: AttendeeField[] = ['email', 'phone', 'first', 'last', 'fullName', 'company', 'title', 'category', 'code'];

/** Guess a mapping from header names. Each column is used at most once. */
export function guessMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  const normed = headers.map(norm);
  for (const field of FIELD_ORDER) {
    for (const re of PATTERNS[field]) {
      const idx = normed.findIndex((h, i) => !used.has(i) && re.test(h));
      if (idx >= 0) {
        mapping[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  // a lone "Name" column next to first/last is just a full name; if first+last exist we don't need it
  if (mapping.first !== undefined && mapping.last !== undefined) delete mapping.fullName;
  return mapping;
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'sir', 'dame', 'shri', 'smt', 'kum', 'sri', 'shrimati']);

/** Split a full name into first/last ("Dr. Anita Rao" → {first: "Anita", last: "Rao"}). */
export function splitFullName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  while (parts.length > 1 && TITLES.has(parts[0]!.toLowerCase().replace(/\.$/, ''))) parts.shift();
  if (parts.length === 0) return { first: '', last: '' };
  if (parts.length === 1) return { first: parts[0]!, last: '' };
  // "Rao, Anita"
  if (parts[0]!.endsWith(',')) return { first: parts.slice(1).join(' '), last: parts[0]!.slice(0, -1) };
  return { first: parts.slice(0, -1).join(' '), last: parts.at(-1)! };
}

export interface MapRowsOptions {
  /** Generate codes for rows without one: (rowIndex) → code. Default "A" + 5-digit row number. */
  makeCode?: (index: number, row: string[]) => string;
  /** Header row present (default true). */
  hasHeader?: boolean;
  /** Keep unmapped columns in attendee.extra keyed by header (default true). */
  keepExtra?: boolean;
}

export interface MapRowsResult {
  attendees: Attendee[];
  skipped: { row: number; reason: string }[];
  duplicates: string[];
}

/** Turn parsed CSV rows into attendees using a mapping. */
export function mapRows(rows: string[][], mapping: ColumnMapping, o: MapRowsOptions = {}): MapRowsResult {
  const hasHeader = o.hasHeader ?? true;
  const headers = hasHeader ? (rows[0] ?? []) : [];
  const body = hasHeader ? rows.slice(1) : rows;
  const mapped = new Set(Object.values(mapping));
  const attendees: Attendee[] = [];
  const skipped: MapRowsResult['skipped'] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const cell = (r: string[], f: AttendeeField) => {
    const i = mapping[f];
    return i === undefined ? '' : (r[i] ?? '').trim();
  };
  body.forEach((r, k) => {
    const rowNo = k + (hasHeader ? 2 : 1);
    let first = cell(r, 'first');
    let last = cell(r, 'last');
    const full = cell(r, 'fullName');
    if (!first && !last && full) ({ first, last } = splitFullName(full));
    if (!first && !last) {
      skipped.push({ row: rowNo, reason: 'no name' });
      return;
    }
    let code = cell(r, 'code');
    if (!code) code = o.makeCode ? o.makeCode(k, r) : `A${String(k + 1).padStart(5, '0')}`;
    if (seen.has(code)) {
      duplicates.push(code);
      skipped.push({ row: rowNo, reason: `duplicate code ${code}` });
      return;
    }
    seen.add(code);
    const a: Attendee = { code, first, last };
    for (const f of ['company', 'title', 'category', 'email', 'phone'] as const) {
      const v = cell(r, f);
      if (v) a[f] = v;
    }
    if (o.keepExtra ?? true) {
      const extra: Record<string, string> = {};
      r.forEach((v, i) => {
        if (mapped.has(i) || !v.trim()) return;
        const key = (headers[i] ?? `col${i + 1}`).trim() || `col${i + 1}`;
        extra[key] = v.trim();
      });
      if (Object.keys(extra).length) a.extra = extra;
    }
    attendees.push(a);
  });
  return { attendees, skipped, duplicates };
}

/** One-shot: CSV text → attendees with guessed mapping (or an explicit one). */
export function importAttendeesCsv(
  text: string,
  o: CsvParseOptions & MapRowsOptions & { mapping?: ColumnMapping } = {},
): MapRowsResult & { mapping: ColumnMapping; headers: string[]; warnings: string[]; delimiter: string } {
  const parsed = parseCsv(text, o);
  const headers = parsed.rows[0] ?? [];
  const mapping = o.mapping ?? guessMapping(headers);
  const res = mapRows(parsed.rows, mapping, o);
  return { ...res, mapping, headers, warnings: parsed.warnings, delimiter: parsed.delimiter };
}
