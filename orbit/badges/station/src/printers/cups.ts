/**
 * CUPS backend — the primary path for the USB-only Pantum BP2310 (Pantum's own driver/PPD in CUPS).
 * Badge → PDF (exact media size) → `lp -d <queue> -n <copies> -o …`. Discovery and driver options come from
 * `lpstat`, `lpinfo` and `lpoptions -l`. All commands go through an injectable `Exec` (tests use fake shims).
 */
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cupsOptions, type DriverOption, type MediaProfile } from '../media.ts';
import { encodePdf } from '../pdf.ts';
import {
  type BackendJobState,
  type PrintBackend,
  PrintError,
  type PrinterStatusLite,
  type ProbeResult,
  type RenderPlan,
  type SubmitRequest,
  unknownStatus,
} from './backend.ts';
import { type Exec, shellQuote } from './exec.ts';

// ---------------------------------------------------------------------------------------------
// Parsers

/** `lpoptions -p Q -l` → options. Line format: `Key/Label: choice *default choice …`. */
export function parseLpoptions(text: string): DriverOption[] {
  const out: DriverOption[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^([^/:\s]+)(?:\/([^:]*))?:\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const choices: string[] = [];
    let dflt: string | null = null;
    for (const tok of m[3]!.split(/\s+/).filter(Boolean)) {
      if (tok.startsWith('*')) {
        dflt = tok.slice(1);
        choices.push(dflt);
      } else choices.push(tok);
    }
    out.push({ key: m[1]!, label: (m[2] ?? m[1]!).trim() || m[1]!, choices, default: dflt });
  }
  return out;
}

/** `lpstat -v` → queue → device URI. */
export function parseLpstatV(text: string): { queue: string; uri: string }[] {
  const out: { queue: string; uri: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^device for ([^:\s]+):\s*(\S+)/.exec(line.trim());
    if (m) out.push({ queue: m[1]!, uri: m[2]! });
  }
  return out;
}

export interface LpinfoDevice {
  cls: string;
  uri: string;
  info?: string;
  makeAndModel?: string;
  deviceId?: string;
  location?: string;
}

/** `lpinfo -v` (one line per device) or `lpinfo -l -v` (blocks). */
export function parseLpinfo(text: string): LpinfoDevice[] {
  const out: LpinfoDevice[] = [];
  const lines = text.split(/\r?\n/);
  let cur: LpinfoDevice | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const dev = /^Device:\s*uri\s*=\s*(\S+)/.exec(line.trim());
    if (dev) {
      cur = { cls: '', uri: dev[1]! };
      out.push(cur);
      continue;
    }
    const kv = /^\s+([a-z-]+)\s*=\s*(.*)$/.exec(raw);
    if (kv && cur) {
      const v = kv[2]!.trim();
      if (kv[1] === 'class') cur.cls = v;
      else if (kv[1] === 'info') cur.info = v;
      else if (kv[1] === 'make-and-model') cur.makeAndModel = v;
      else if (kv[1] === 'device-id') cur.deviceId = v;
      else if (kv[1] === 'location') cur.location = v;
      continue;
    }
    const short = /^(\S+)\s+(\S+:\S*)$/.exec(line.trim());
    if (short) {
      cur = null;
      out.push({ cls: short[1]!, uri: short[2]! });
    }
  }
  return out;
}

export interface Ieee1284Id {
  raw: string;
  manufacturer?: string;
  model?: string;
  commandSet: string[];
  /** The printer itself advertises a driverless PDL (PWG raster / URF / IPP-everywhere / PDF). */
  driverlessHint: boolean;
}

/** Parse an IEEE-1284 device ID (`MFG:Pantum;CMD:GDI,…;MDL:BP2310 Series;`). */
export function parseDeviceId(raw: string): Ieee1284Id {
  const fields: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    fields[part.slice(0, i).trim().toUpperCase()] = part.slice(i + 1).trim();
  }
  const cmd = (fields.CMD ?? fields['COMMAND SET'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    raw,
    manufacturer: fields.MFG ?? fields.MANUFACTURER,
    model: fields.MDL ?? fields.MODEL,
    commandSet: cmd,
    driverlessHint: cmd.some((c) => /^(PWG|PWGRaster|URF|AppleRaster|IPP|PDF)$/i.test(c)),
  };
}

/** `request id is Q-42 (1 file(s))` → `Q-42`. */
export function parseRequestId(text: string): string | null {
  return /request id is (\S+)/.exec(text)?.[1] ?? null;
}

/** `lpstat -l -p Q` → printer status. */
export function parseLpstatP(text: string, queue: string): PrinterStatusLite {
  const lines = text.split(/\r?\n/);
  const head = lines.find((l) => l.startsWith(`printer ${queue} `)) ?? '';
  if (!head) return unknownStatus(`CUPS queue ${queue} not found`);
  const disabled = /\bdisabled\b/.test(head);
  const printing = /\bnow printing\b/.test(head);
  const alerts = (lines.find((l) => /^\s*Alerts:/.test(l)) ?? '')
    .replace(/^\s*Alerts:\s*/, '')
    .split(/\s+/)
    .filter((r) => r && r !== 'none');
  // reason text CUPS prints on the line(s) after a disabled printer header
  const idx = lines.indexOf(head);
  const msgLine = lines[idx + 1] && /^\s/.test(lines[idx + 1]!) && !/^\s*[A-Z][A-Za-z -]*:/.test(lines[idx + 1]!) ? lines[idx + 1]!.trim() : '';
  const has = (k: string) => alerts.some((a) => a === k || a.startsWith(`${k}-`));
  const mediaEmpty = has('media-empty') || has('media-needed');
  const mediaJam = has('media-jam');
  const doorOpen = has('door-open') || has('cover-open');
  const offline = has('offline') || /unplugged|not connected|offline/i.test(msgLine);
  const tonerEmpty = has('toner-empty') || has('marker-supply-empty');
  const tonerLow = tonerEmpty || has('toner-low') || has('marker-supply-low');
  const state: PrinterStatusLite['state'] = disabled ? 'stopped' : printing ? 'processing' : 'idle';
  let summary = 'Ready';
  if (mediaJam) summary = 'Paper jam';
  else if (mediaEmpty) summary = 'Out of paper';
  else if (doorOpen) summary = 'Cover open';
  else if (tonerEmpty) summary = 'Toner empty';
  else if (offline) summary = 'Offline';
  else if (disabled) summary = 'Stopped';
  else if (printing) summary = 'Printing';
  if (tonerLow && summary === 'Ready') summary = 'Toner low';
  return {
    state,
    summary,
    acceptingJobs: !/not accepting/.test(text),
    tonerPercent: null,
    tonerLow,
    mediaEmpty,
    mediaJam,
    doorOpen,
    offline,
    hasError: disabled || mediaEmpty || mediaJam || doorOpen || tonerEmpty || offline,
    reasons: alerts,
    message: msgLine || undefined,
    checkedAt: new Date().toISOString(),
  };
}

/** Job ids listed by `lpstat -W … -o Q` (first column). */
export function parseLpstatJobs(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0] ?? '')
    .filter((id) => /-\d+$/.test(id));
}

// ---------------------------------------------------------------------------------------------
// Discovery

export interface CupsDiscovery {
  available: boolean;
  queues: { queue: string; uri: string | null; usb: boolean; pantum: boolean }[];
  usbDevices: (LpinfoDevice & { id?: Ieee1284Id; hasQueue: boolean; suggestedQueue: string; setupCommand: string })[];
  error?: string;
}

export function suggestQueueName(d: LpinfoDevice): string {
  const base = (d.makeAndModel || d.info || decodeURIComponent(d.uri.replace(/^usb:\/\//, '').split('?')[0] ?? 'Printer'))
    .replace(/\bseries\b/gi, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base.slice(0, 40) || 'Badge_Printer';
}

export function lpadminArgs(queue: string, deviceUri: string, o: { ppd?: string; model?: string }): string[] {
  const args = ['-p', queue, '-E', '-v', deviceUri];
  if (o.ppd) args.push('-P', o.ppd);
  else args.push('-m', o.model || 'everywhere');
  args.push('-o', 'printer-is-shared=false');
  return args;
}

export async function discoverCups(exec: Exec, readSysDeviceIds: () => string[] = readUsbmiscDeviceIds): Promise<CupsDiscovery> {
  const e = await exec('lpstat', ['-e']);
  if (e.code === 127) return { available: false, queues: [], usbDevices: [], error: 'CUPS is not installed (lpstat not found)' };
  const v = await exec('lpstat', ['-v']);
  const uris = new Map(parseLpstatV(v.stdout).map((x) => [x.queue, x.uri]));
  const names = e.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const q of uris.keys()) if (!names.includes(q)) names.push(q);
  const queues = names.map((q) => {
    const uri = uris.get(q) ?? null;
    return { queue: q, uri, usb: !!uri?.startsWith('usb:'), pantum: /pantum/i.test(q + ' ' + (uri ?? '')) };
  });
  const li = await exec('lpinfo', ['-l', '-v'], { timeoutMs: 30_000 });
  let devices = li.code === 0 ? parseLpinfo(li.stdout) : [];
  if (li.code === 0 && devices.length === 0) devices = parseLpinfo((await exec('lpinfo', ['-v'], { timeoutMs: 30_000 })).stdout);
  const sysIds = readSysDeviceIds();
  const usbDevices = devices
    .filter((d) => d.uri.startsWith('usb:'))
    .map((d) => {
      const rawId = d.deviceId || sysIds.find((s) => d.makeAndModel && s.includes(d.makeAndModel.split(' ')[1] ?? '\u0000')) || sysIds[0];
      const suggestedQueue = suggestQueueName(d);
      return {
        ...d,
        id: rawId ? parseDeviceId(rawId) : undefined,
        hasQueue: queues.some((q) => q.uri === d.uri),
        suggestedQueue,
        setupCommand: `sudo lpadmin ${shellQuote(lpadminArgs(suggestedQueue, d.uri, { model: '<pantum-model.ppd from: lpinfo -m | grep -i pantum>' }))}`,
      };
    });
  return { available: true, queues, usbDevices, error: li.code !== 0 ? `lpinfo failed (${li.stderr.trim() || li.code}) — USB devices may need root to list` : undefined };
}

/** IEEE-1284 ids from the Linux usblp driver (`/sys/class/usbmisc/lp*\/device/ieee1284_id`). */
export function readUsbmiscDeviceIds(base = '/sys/class/usbmisc'): string[] {
  try {
    return readdirSync(base)
      .filter((d) => /^lp\d+$/.test(d))
      .map((d) => {
        try {
          return readFileSync(join(base, d, 'device', 'ieee1284_id'), 'utf8').trim();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Create a CUPS queue (needs lpadmin rights). On failure returns the exact command to run. */
export async function cupsSetup(
  exec: Exec,
  o: { queue: string; deviceUri: string; ppd?: string; model?: string },
): Promise<{ ok: boolean; command: string; output: string }> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(o.queue)) throw new PrintError('queue name: letters, digits, _ and - only');
  if (!/^[a-z][a-z0-9+.-]*:\S+$/i.test(o.deviceUri)) throw new PrintError('deviceUri looks invalid');
  if (o.ppd && !/^[\w./+-]+$/.test(o.ppd)) throw new PrintError('ppd path looks invalid');
  if (o.model && !/^[\w./:+-]+$/.test(o.model)) throw new PrintError('model looks invalid');
  const args = lpadminArgs(o.queue, o.deviceUri, o);
  const command = `sudo lpadmin ${shellQuote(args)}`;
  const r = await exec('lpadmin', args, { timeoutMs: 30_000 });
  if (r.code !== 0) return { ok: false, command, output: (r.stderr || r.stdout).trim() };
  await exec('cupsenable', [o.queue]);
  await exec('cupsaccept', [o.queue]);
  return { ok: true, command, output: (r.stdout + r.stderr).trim() };
}

// ---------------------------------------------------------------------------------------------
// Backend

export interface CupsBackendOptions {
  queue: string;
  exec: Exec;
  /** Where PDFs are written before `lp` (deleted afterwards). */
  spoolDir: string;
  /** Embed 1-bit images instead of 8-bit gray. Default false. */
  bitonal?: boolean;
  readSysDeviceIds?: () => string[];
}

export class CupsBackend implements PrintBackend {
  readonly kind = 'cups' as const;
  private options: DriverOption[] | null = null;

  private o: CupsBackendOptions;

  constructor(o: CupsBackendOptions) {
    this.o = o;
    if (!/^[A-Za-z0-9_.@-]{1,127}$/.test(o.queue)) throw new PrintError(`invalid CUPS queue name ${o.queue}`);
  }

  async driverOptions(refresh = false): Promise<DriverOption[]> {
    if (this.options && !refresh) return this.options;
    const r = await this.o.exec('lpoptions', ['-p', this.o.queue, '-l']);
    if (r.code === 127) throw new PrintError('CUPS is not installed on the station (lpoptions not found).', { code: 'no-cups' });
    if (r.code !== 0) throw new PrintError(`lpoptions failed for ${this.o.queue}: ${r.stderr.trim()}`, { code: 'cups-error' });
    this.options = parseLpoptions(r.stdout);
    return this.options;
  }

  async probe(): Promise<ProbeResult> {
    const driverOptions = await this.driverOptions(true);
    const v = await this.o.exec('lpstat', ['-v', this.o.queue]);
    const uri = parseLpstatV(v.stdout)[0]?.uri ?? null;
    let deviceId: string | null = null;
    if (uri) {
      const li = await this.o.exec('lpinfo', ['-l', '-v'], { timeoutMs: 30_000 });
      if (li.code === 0) deviceId = parseLpinfo(li.stdout).find((d) => d.uri === uri)?.deviceId ?? null;
    }
    if (!deviceId && uri?.startsWith('usb:')) deviceId = (this.o.readSysDeviceIds ?? readUsbmiscDeviceIds)()[0] ?? null;
    const res = driverOptions.find((x) => x.key === 'Resolution');
    const resolutions = (res?.choices ?? []).map((c) => Number(/(\d+)/.exec(c)?.[1])).filter((n) => n > 0);
    const status = await this.status();
    const id = deviceId ? parseDeviceId(deviceId) : null;
    return {
      name: this.o.queue,
      makeAndModel: id ? [id.manufacturer, id.model].filter(Boolean).join(' ') : undefined,
      formats: ['application/pdf'],
      resolutions,
      driverOptions,
      deviceId,
      uri,
      status,
    };
  }

  async status(): Promise<PrinterStatusLite> {
    const r = await this.o.exec('lpstat', ['-l', '-p', this.o.queue]);
    if (r.code === 127) return unknownStatus('CUPS is not installed on the station');
    if (r.code !== 0) return unknownStatus(r.stderr.trim() || `CUPS queue ${this.o.queue} not found`);
    const s = parseLpstatP(r.stdout, this.o.queue);
    const a = await this.o.exec('lpstat', ['-a', this.o.queue]);
    if (a.code === 0 && /not accepting/.test(a.stdout)) s.acceptingJobs = false;
    return s;
  }

  async renderPlan(profile: MediaProfile | null, preferDpi: number): Promise<RenderPlan> {
    const n = profile?.resolution ? Number(/(\d+)/.exec(profile.resolution)?.[1]) : NaN;
    // the driver re-rasterises at its own resolution; 300-600 dpi source is plenty for a badge
    const dpi = Number.isFinite(n) && n > 0 ? Math.min(600, Math.max(150, n)) : preferDpi;
    return { dpi, marginsMm: 4.2 };
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    let driver: DriverOption[] = [];
    try {
      driver = await this.driverOptions();
    } catch (e) {
      if (e instanceof PrintError && e.code === 'no-cups') throw e;
    }
    const opts = req.profile ? cupsOptions(req.profile, driver) : { 'fit-to-page': 'false', scaling: '100', 'print-scaling': 'none', PageSize: pageSizeFor(req.page, driver) };
    mkdirSync(this.o.spoolDir, { recursive: true });
    const file = join(this.o.spoolDir, `${req.jobId}.pdf`);
    writeFileSync(file, encodePdf(req.pages, { dpi: req.dpi, title: req.jobName, bitsPerComponent: this.o.bitonal ? 1 : 8 }));
    const args = ['-d', this.o.queue, '-n', String(Math.max(1, req.copies)), '-t', req.jobName.replace(/[^\x20-\x7e]/g, '?').slice(0, 100)];
    for (const [k, v] of Object.entries(opts)) args.push('-o', `${k}=${v}`);
    args.push('--', file);
    try {
      const r = await this.o.exec('lp', args, { timeoutMs: 60_000 });
      if (r.code === 127) throw new PrintError('CUPS is not installed on the station (lp not found).', { code: 'no-cups' });
      if (r.code !== 0) {
        const msg = (r.stderr || r.stdout).trim();
        const retryable = /busy|temporarily|try again|unable to connect|connection refused/i.test(msg);
        throw new PrintError(`CUPS refused the job: ${msg || `exit ${r.code}`}`, { retryable, code: 'cups-error' });
      }
      const id = parseRequestId(r.stdout + r.stderr);
      if (!id) throw new PrintError(`lp did not return a job id: ${r.stdout.trim()}`, { code: 'cups-error' });
      return { externalId: id };
    } finally {
      try {
        unlinkSync(file);
      } catch {
        /* lp may have consumed it */
      }
    }
  }

  async jobState(externalId: string): Promise<BackendJobState> {
    const nc = await this.o.exec('lpstat', ['-W', 'not-completed', '-o', this.o.queue]);
    if (nc.code === 0 && parseLpstatJobs(nc.stdout).includes(externalId)) {
      const s = await this.status();
      if (s.state === 'processing') return { state: 'processing', reasons: s.reasons };
      if (s.hasError || s.state === 'stopped') return { state: 'held', reasons: s.reasons, message: s.summary };
      return { state: 'pending', reasons: s.reasons };
    }
    return { state: 'done', reasons: [] };
  }

  async cancel(externalId: string): Promise<void> {
    await this.o.exec('cancel', [externalId]);
  }
}

function pageSizeFor(page: { width: number; height: number }, driver: DriverOption[]): string {
  const ps = driver.find((o) => o.key === 'PageSize');
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const named: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], A6: [105, 148], B5: [176, 250], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
  for (const [n, [w, h]] of Object.entries(named)) {
    if (near(page.width, w) && near(page.height, h) && (!ps || ps.choices.includes(n))) return n;
  }
  return `Custom.${Math.round(page.width * 100) / 100}x${Math.round(page.height * 100) / 100}mm`;
}
