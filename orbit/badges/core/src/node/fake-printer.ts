/**
 * FakeIppPrinter — a small but realistic IPP Everywhere / Mopria / AirPrint printer emulating a
 * Pantum BP2310 (mono laser). It decodes PWG Raster and URF jobs back to GrayBitmaps (and optional
 * PNG files), so tests, the station's "virtual printer" and demos can verify exactly what would print.
 *
 * Node-only (node:http, node:fs).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { GrayBitmap } from '../bitmap.ts';
import {
  type IppAttribute,
  type IppMessage,
  IppOp,
  IppStatus,
  attr,
  decodeIpp,
  encodeIpp,
  findAttr,
  simplifyAttributes,
  type SimpleObject,
} from '../ipp.ts';
import { decodePwgRaster } from '../pwg.ts';
import { decodeUrf } from '../urf.ts';
import { encodePng } from '../png.ts';

export type FakeFormats = 'pwg' | 'urf' | 'both';

export interface FakePrinterOptions {
  /** 0 = random free port (default). */
  port?: number;
  host?: string;
  formats?: FakeFormats;
  /** Advertised raster resolutions (dpi). Default [300, 600]. */
  resolutions?: number[];
  /** Resource path. Default /ipp/print. */
  path?: string;
  makeAndModel?: string;
  name?: string;
  location?: string;
  /** Directory to write decoded pages (job-<id>-p<n>.png) and raw documents. */
  outDir?: string;
  savePng?: boolean;
  saveRaw?: boolean;
  /** Time a job spends "printing" before completing (ms). Default 0 (completes immediately). */
  processingMs?: number;
  /** Toner level 0-100. Default 82. */
  tonerLevel?: number;
  /** Toner consumed per page in percent. Default 0. */
  tonerPerPage?: number;
  /** media-ready (loaded paper). Default iso_a4. */
  mediaReady?: string[];
  /** Unprintable margins in hundredths of mm. Default 420 (4.2 mm). */
  marginHmm?: number;
  log?: (msg: string) => void;
}

export interface FakeJob {
  id: number;
  uri: string;
  name: string;
  user: string;
  format: string;
  state: number;
  stateReasons: string[];
  stateMessage: string;
  createdAt: number;
  completedAt?: number;
  /** Decoded pages. */
  pages: GrayBitmap[];
  /** Decoded raster page headers (PWG or URF). */
  pageHeaders: unknown[];
  /** Simplified operation + job attributes from the request. */
  operationAttributes: SimpleObject;
  jobAttributes: SimpleObject;
  documentBytes: number;
  files: string[];
  /** Raw document bytes (kept for tests). */
  document: Uint8Array;
}

const PANTUM_MEDIA = [
  'iso_a4_210x297mm',
  'iso_a5_148x210mm',
  'iso_a6_105x148mm',
  'iso_b5_176x250mm',
  'jis_b5_182x257mm',
  'na_letter_8.5x11in',
  'na_legal_8.5x14in',
  'na_executive_7.25x10.5in',
  'na_number-10_4.125x9.5in',
  'iso_dl_110x220mm',
  'iso_c5_162x229mm',
  'na_index-4x6_4x6in',
  'custom_min_76.2x116mm',
  'custom_max_216x356mm',
];

function mediaDims(name: string): [number, number] | null {
  const m = /_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(mm|in)$/.exec(name);
  if (!m) return null;
  const k = m[3] === 'in' ? 2540 : 100;
  return [Math.round(Number(m[1]) * k), Math.round(Number(m[2]) * k)];
}

export class FakeIppPrinter extends EventEmitter {
  readonly opts: Required<Omit<FakePrinterOptions, 'outDir' | 'log' | 'port'>> & Pick<FakePrinterOptions, 'outDir' | 'log'>;
  readonly jobs: FakeJob[] = [];
  private server: Server | null = null;
  private nextJobId = 101;
  private busyCount = 0;
  private failNextStatus: number | null = null;
  private mediaEmpty = false;
  private stopped = false;
  private accepting = true;
  private doorOpen = false;
  private extraReasons: string[] = [];
  private startedAt = Date.now();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  port = 0;
  host = '127.0.0.1';
  /** Number of IPP requests received, by operation id. */
  readonly requestCounts = new Map<number, number>();

  private constructor(o: FakePrinterOptions) {
    super();
    this.opts = {
      host: o.host ?? '127.0.0.1',
      formats: o.formats ?? 'both',
      resolutions: o.resolutions ?? [300, 600],
      path: o.path ?? '/ipp/print',
      makeAndModel: o.makeAndModel ?? 'Pantum BP2310 Series',
      name: o.name ?? 'Pantum-BP2310-5A3F',
      location: o.location ?? 'Registration desk',
      outDir: o.outDir,
      savePng: o.savePng ?? Boolean(o.outDir),
      saveRaw: o.saveRaw ?? false,
      processingMs: o.processingMs ?? 0,
      tonerLevel: o.tonerLevel ?? 82,
      tonerPerPage: o.tonerPerPage ?? 0,
      mediaReady: o.mediaReady ?? ['iso_a4_210x297mm'],
      marginHmm: o.marginHmm ?? 420,
      log: o.log,
    };
    this.host = this.opts.host;
  }

  /** Start listening; resolves once the port is bound. */
  static async start(o: FakePrinterOptions = {}): Promise<FakeIppPrinter> {
    const p = new FakeIppPrinter(o);
    if (p.opts.outDir) mkdirSync(p.opts.outDir, { recursive: true });
    p.server = createServer((req, res) => {
      p.handle(req, res).catch((e) => {
        p.opts.log?.(`fake printer error: ${(e as Error).stack ?? e}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      p.server!.once('error', reject);
      p.server!.listen(o.port ?? 0, p.host, () => resolve());
    });
    p.port = (p.server.address() as AddressInfo).port;
    p.opts.log?.(`virtual ${p.opts.makeAndModel} listening on ${p.uri}`);
    return p;
  }

  get uri(): string {
    return `ipp://${this.host}:${this.port}${this.opts.path}`;
  }
  get url(): string {
    return `http://${this.host}:${this.port}${this.opts.path}`;
  }

  async close(): Promise<void> {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (!this.server) return;
    const s = this.server;
    this.server = null;
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }

  // ---- simulation controls -----------------------------------------------------------------

  /** Respond server-error-busy to the next `n` Print-Job requests. */
  setBusy(n: number | boolean = 1): void {
    this.busyCount = n === true ? Infinity : n === false ? 0 : n;
  }
  /** Respond with `status` to the next Print-Job (one-shot). */
  failNextPrintJob(status: number): void {
    this.failNextStatus = status;
  }
  /** Out of paper: printer stops, new jobs wait in processing-stopped until paper is loaded. */
  setMediaEmpty(empty: boolean): void {
    this.mediaEmpty = empty;
    if (!empty) this.resumeStuckJobs();
  }
  setDoorOpen(open: boolean): void {
    this.doorOpen = open;
    if (!open) this.resumeStuckJobs();
  }
  setStopped(stopped: boolean): void {
    this.stopped = stopped;
    if (!stopped) this.resumeStuckJobs();
  }
  setAcceptingJobs(accepting: boolean): void {
    this.accepting = accepting;
  }
  setTonerLevel(level: number): void {
    this.opts.tonerLevel = Math.max(0, Math.min(100, level));
  }
  /** Additional raw printer-state-reasons keywords (e.g. 'media-jam-error'). */
  setExtraReasons(reasons: string[]): void {
    this.extraReasons = [...reasons];
  }

  /** Resolve when at least `count` jobs reached a terminal state. */
  waitForJobs(count: number, timeoutMs = 10000): Promise<FakeJob[]> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const done = this.jobs.filter((j) => j.state >= 7);
        if (done.length >= count) {
          cleanup();
          resolve(done);
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`timeout waiting for ${count} job(s); have ${this.jobs.length}`));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.off('job-state', check);
      };
      this.on('job-state', check);
      check();
    });
  }

  get printerHalted(): boolean {
    return this.mediaEmpty || this.stopped || this.doorOpen || this.extraReasons.some((r) => r.endsWith('-error'));
  }

  // ---- attributes ----------------------------------------------------------------------------

  private stateReasons(): string[] {
    const r: string[] = [];
    if (this.mediaEmpty) r.push('media-empty-error', 'media-needed-error');
    if (this.doorOpen) r.push('door-open-error');
    if (this.stopped) r.push('paused');
    const t = this.opts.tonerLevel;
    if (t <= 0) r.push('toner-empty-error');
    else if (t <= 10) r.push('toner-low-warning');
    r.push(...this.extraReasons);
    return r.length ? r : ['none'];
  }

  private printerState(): number {
    if (this.printerHalted) return 5;
    return this.jobs.some((j) => j.state === 5) ? 4 : 3;
  }

  private formats(): string[] {
    const f = ['application/octet-stream'];
    if (this.opts.formats !== 'urf') f.push('image/pwg-raster');
    if (this.opts.formats !== 'pwg') f.push('image/urf');
    return f;
  }

  printerAttributes(): IppAttribute[] {
    const o = this.opts;
    const res = o.resolutions;
    const margin = o.marginHmm;
    const mediaCol = (name: string, type = 'stationery', source = 'auto'): IppAttribute[] => {
      const d = mediaDims(name) ?? [21000, 29700];
      return [
        attr.collection('media-size', [attr.integer('x-dimension', d[0]), attr.integer('y-dimension', d[1])]),
        attr.keyword('media-size-name', name),
        attr.integer('media-top-margin', margin),
        attr.integer('media-bottom-margin', margin),
        attr.integer('media-left-margin', margin),
        attr.integer('media-right-margin', margin),
        attr.keyword('media-source', source),
        attr.keyword('media-type', type),
      ];
    };
    const dbNames = PANTUM_MEDIA.filter((m) => !m.startsWith('custom_'));
    const statusMsg = this.mediaEmpty ? 'Out of paper. Load paper in tray.' : this.doorOpen ? 'Cover open.' : this.printerState() === 4 ? 'Printing' : 'Ready';
    const attrs: IppAttribute[] = [
      attr.uri('printer-uri-supported', this.uri),
      attr.keyword('uri-security-supported', 'none'),
      attr.keyword('uri-authentication-supported', 'none'),
      attr.name('printer-name', o.name),
      attr.text('printer-info', o.makeAndModel),
      attr.text('printer-make-and-model', o.makeAndModel),
      attr.text('printer-location', o.location),
      attr.uri('printer-more-info', `http://${this.host}:${this.port}/`),
      attr.uri('printer-uuid', 'urn:uuid:4e9d6c1a-5a3f-4b2e-9c11-00c0ee5a3f01'),
      attr.text('printer-device-id', `MFG:Pantum;CMD:PJL,PWGRaster,URF;MDL:BP2310 Series;CLS:PRINTER;DES:${o.makeAndModel};`),
      attr.text('printer-firmware-string-version', 'V1.0.17'),
      attr.enum('printer-state', this.printerState()),
      attr.keyword('printer-state-reasons', ...this.stateReasons()),
      attr.text('printer-state-message', statusMsg),
      attr.boolean('printer-is-accepting-jobs', this.accepting),
      attr.integer('queued-job-count', this.jobs.filter((j) => j.state < 7).length),
      attr.integer('printer-up-time', Math.max(1, Math.floor((Date.now() - this.startedAt) / 1000))),
      attr.dateTime('printer-current-time', new Date()),
      attr.keyword('printer-kind', 'document'),
      attr.enum(
        'operations-supported',
        IppOp.PrintJob,
        IppOp.ValidateJob,
        IppOp.CancelJob,
        IppOp.GetJobAttributes,
        IppOp.GetJobs,
        IppOp.GetPrinterAttributes,
      ),
      attr.keyword('ipp-versions-supported', '1.0', '1.1', '2.0'),
      attr.keyword('ipp-features-supported', ...(o.formats !== 'pwg' ? ['airprint-1.7', 'ipp-everywhere'] : ['ipp-everywhere'])),
      attr.charset('charset-configured', 'utf-8'),
      attr.charset('charset-supported', 'utf-8'),
      attr.naturalLanguage('natural-language-configured', 'en'),
      attr.naturalLanguage('generated-natural-language-supported', 'en'),
      attr.keyword('compression-supported', 'none'),
      attr.keyword('pdl-override-supported', 'attempted'),
      attr.boolean('multiple-document-jobs-supported', false),
      attr.mimeMediaType('document-format-default', 'application/octet-stream'),
      attr.mimeMediaType('document-format-supported', ...this.formats()),
      attr.boolean('color-supported', false),
      attr.keyword('print-color-mode-supported', 'auto', 'monochrome'),
      attr.keyword('print-color-mode-default', 'monochrome'),
      attr.keyword('sides-supported', 'one-sided'),
      attr.keyword('sides-default', 'one-sided'),
      attr.range('copies-supported', [1, 99]),
      attr.integer('copies-default', 1),
      attr.enum('print-quality-supported', 3, 4, 5),
      attr.enum('print-quality-default', 4),
      attr.enum('orientation-requested-supported', 3, 4, 5, 6),
      attr.enum('orientation-requested-default', 3),
      attr.resolution('printer-resolution-supported', ...res.map((d) => [d, d, 3] as [number, number, 3])),
      attr.resolution('printer-resolution-default', [Math.max(...res), Math.max(...res), 3]),
      attr.keyword('print-content-optimize-supported', 'auto', 'graphics', 'photo', 'text', 'text-and-graphics'),
      attr.keyword('media-supported', ...PANTUM_MEDIA),
      attr.keyword('media-default', 'iso_a4_210x297mm'),
      attr.keyword('media-ready', ...o.mediaReady),
      attr.keyword('media-type-supported', 'stationery', 'stationery-lightweight', 'stationery-heavyweight', 'cardstock', 'labels', 'envelope', 'transparency'),
      attr.keyword('media-source-supported', 'auto', 'main', 'manual'),
      attr.integer('media-top-margin-supported', margin),
      attr.integer('media-bottom-margin-supported', margin),
      attr.integer('media-left-margin-supported', margin),
      attr.integer('media-right-margin-supported', margin),
      attr.keyword('media-col-supported', 'media-size', 'media-top-margin', 'media-left-margin', 'media-right-margin', 'media-bottom-margin', 'media-type', 'media-source'),
      attr.collection('media-col-default', mediaCol('iso_a4_210x297mm')),
      attr.collection('media-col-ready', ...o.mediaReady.map((m) => mediaCol(m, 'stationery', 'main'))),
      attr.collection('media-col-database', ...dbNames.map((m) => mediaCol(m))),
      attr.keyword('job-creation-attributes-supported', 'copies', 'media', 'media-col', 'orientation-requested', 'print-color-mode', 'print-quality', 'printer-resolution', 'sides', 'print-content-optimize'),
      attr.keyword('which-jobs-supported', 'completed', 'not-completed'),
      attr.text('marker-names', 'Black Toner'),
      attr.keyword('marker-types', 'toner'),
      attr.name('marker-colors', '#000000'),
      attr.integer('marker-levels', Math.round(o.tonerLevel)),
      attr.integer('marker-low-levels', 10),
      attr.integer('marker-high-levels', 100),
    ];
    if (o.formats !== 'urf') {
      attrs.push(
        attr.resolution('pwg-raster-document-resolution-supported', ...res.map((d) => [d, d, 3] as [number, number, 3])),
        attr.keyword('pwg-raster-document-type-supported', 'black_1', 'sgray_8'),
        attr.keyword('pwg-raster-document-sheet-back', 'normal'),
      );
    }
    if (o.formats !== 'pwg') {
      attrs.push(attr.keyword('urf-supported', 'V1.4', 'CP1', 'W8', `RS${[...res].sort((a, b) => a - b).join('-')}`, 'IS1', 'MT1-3-4-5-8', 'OB10', 'PQ3-4-5', 'FN3'));
    }
    return attrs;
  }

  // ---- HTTP / IPP handling ----------------------------------------------------------------------

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET') {
      const jobs = this.jobs.slice(-20).reverse();
      const html = `<!doctype html><meta charset="utf-8"><title>${this.opts.makeAndModel} (virtual)</title>
<body style="font:14px system-ui;margin:24px"><h1>${this.opts.makeAndModel} — virtual printer</h1>
<p>IPP URI: <code>${this.uri}</code> · formats: ${this.formats().join(', ')} · toner ${this.opts.tonerLevel}%</p>
<ul>${jobs.map((j) => `<li>#${j.id} ${escapeHtml(j.name)} — ${j.pages.length} page(s), state ${j.state}</li>`).join('')}</ul></body>`;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'GET, POST' });
      res.end();
      return;
    }
    const ct = String(req.headers['content-type'] ?? '');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = new Uint8Array(Buffer.concat(chunks));
    if (!ct.startsWith('application/ipp')) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('expected application/ipp');
      return;
    }
    let msg: IppMessage;
    try {
      msg = decodeIpp(body);
    } catch (e) {
      this.reply(res, { version: [1, 1], code: 0, requestId: 0, groups: [] }, IppStatus.clientErrorBadRequest, [], `bad request: ${(e as Error).message}`);
      return;
    }
    this.requestCounts.set(msg.code, (this.requestCounts.get(msg.code) ?? 0) + 1);
    if (msg.version[0] !== 1 && msg.version[0] !== 2) {
      this.reply(res, msg, IppStatus.serverErrorVersionNotSupported, []);
      return;
    }
    const op = msg.groups[0];
    if (!op || op.tag !== 'operation' || op.attributes[0]?.name !== 'attributes-charset' || op.attributes[1]?.name !== 'attributes-natural-language') {
      this.reply(res, msg, IppStatus.clientErrorBadRequest, [], 'operation attributes must start with attributes-charset, attributes-natural-language');
      return;
    }
    if (!findAttr(msg, 'printer-uri', 'operation') && !findAttr(msg, 'job-uri', 'operation')) {
      this.reply(res, msg, IppStatus.clientErrorBadRequest, [], 'missing printer-uri');
      return;
    }
    switch (msg.code) {
      case IppOp.GetPrinterAttributes:
        return this.getPrinterAttributes(res, msg);
      case IppOp.PrintJob:
        return this.printJob(res, msg, false);
      case IppOp.ValidateJob:
        return this.printJob(res, msg, true);
      case IppOp.GetJobAttributes:
        return this.getJobAttributes(res, msg);
      case IppOp.GetJobs:
        return this.getJobs(res, msg);
      case IppOp.CancelJob:
        return this.cancelJob(res, msg);
      default:
        this.reply(res, msg, IppStatus.serverErrorOperationNotSupported, []);
    }
  }

  private reply(
    res: ServerResponse,
    req: IppMessage,
    status: number,
    groups: { tag: 'printer' | 'job' | 'unsupported'; attributes: IppAttribute[] }[],
    message?: string,
  ): void {
    const ops: IppAttribute[] = [attr.charset('attributes-charset', 'utf-8'), attr.naturalLanguage('attributes-natural-language', 'en')];
    if (message) ops.push(attr.text('status-message', message));
    const out = encodeIpp({
      version: req.version[0] === 1 || req.version[0] === 2 ? req.version : [1, 1],
      code: status,
      requestId: req.requestId,
      groups: [{ tag: 'operation', attributes: ops }, ...groups],
    });
    res.writeHead(200, { 'content-type': 'application/ipp', 'content-length': out.length });
    res.end(out);
  }

  private getPrinterAttributes(res: ServerResponse, msg: IppMessage): void {
    const req = (findAttr(msg, 'requested-attributes', 'operation')?.values ?? []).map(String);
    let attrs = this.printerAttributes();
    const groups = new Set(['all', 'printer-description', 'job-template', 'media-col-database']);
    if (req.length && !req.some((r) => groups.has(r))) attrs = attrs.filter((a) => req.includes(a.name));
    else if (req.length && !req.includes('all') && !req.includes('media-col-database')) attrs = attrs.filter((a) => a.name !== 'media-col-database');
    this.reply(res, msg, IppStatus.successfulOk, [{ tag: 'printer', attributes: attrs }]);
  }

  private jobAttrs(j: FakeJob): IppAttribute[] {
    return [
      attr.integer('job-id', j.id),
      attr.uri('job-uri', j.uri),
      attr.uri('job-printer-uri', this.uri),
      attr.name('job-name', j.name),
      attr.name('job-originating-user-name', j.user),
      attr.enum('job-state', j.state),
      attr.keyword('job-state-reasons', ...(j.stateReasons.length ? j.stateReasons : ['none'])),
      attr.text('job-state-message', j.stateMessage),
      attr.mimeMediaType('document-format', j.format),
      attr.integer('job-impressions-completed', j.state === 9 ? j.pages.length : 0),
      attr.integer('time-at-creation', Math.floor((j.createdAt - this.startedAt) / 1000)),
      j.completedAt
        ? attr.integer('time-at-completed', Math.floor((j.completedAt - this.startedAt) / 1000))
        : attr.noValue('time-at-completed'),
    ];
  }

  private setJobState(j: FakeJob, state: number, reasons: string[], message: string): void {
    j.state = state;
    j.stateReasons = reasons;
    j.stateMessage = message;
    if (state >= 7) j.completedAt = Date.now();
    this.emit('job-state', j);
  }

  private schedule(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  private finishJob(j: FakeJob): void {
    if (j.state >= 7) return;
    if (this.printerHalted) {
      this.setJobState(j, 6, ['printer-stopped', ...(this.mediaEmpty ? ['media-empty-error'] : [])], 'Printer stopped');
      return;
    }
    this.setJobState(j, 5, ['job-printing'], 'Printing');
    const done = () => {
      if (j.state !== 5) return;
      if (this.printerHalted) {
        this.setJobState(j, 6, ['printer-stopped'], 'Printer stopped');
        return;
      }
      this.opts.tonerLevel = Math.max(0, this.opts.tonerLevel - this.opts.tonerPerPage * j.pages.length);
      this.setJobState(j, 9, ['job-completed-successfully'], 'Completed');
      this.opts.log?.(`job ${j.id} "${j.name}" printed ${j.pages.length} page(s)`);
    };
    if (this.opts.processingMs > 0) this.schedule(done, this.opts.processingMs);
    else done();
  }

  private resumeStuckJobs(): void {
    if (this.printerHalted) return;
    for (const j of this.jobs) if (j.state === 6) {
      j.state = 3;
      this.finishJob(j);
    }
  }

  private printJob(res: ServerResponse, msg: IppMessage, validateOnly: boolean): void {
    const format = String(findAttr(msg, 'document-format', 'operation')?.values[0] ?? 'application/octet-stream');
    if (!validateOnly) {
      if (this.failNextStatus !== null) {
        const s = this.failNextStatus;
        this.failNextStatus = null;
        this.reply(res, msg, s, [], 'simulated failure');
        return;
      }
      if (this.busyCount > 0) {
        this.busyCount--;
        this.reply(res, msg, IppStatus.serverErrorBusy, [], 'Printer is busy');
        return;
      }
    }
    if (!this.accepting) {
      this.reply(res, msg, IppStatus.serverErrorNotAcceptingJobs, [], 'Printer is not accepting jobs');
      return;
    }
    if (!this.formats().includes(format)) {
      this.reply(res, msg, IppStatus.clientErrorDocumentFormatNotSupported, [
        { tag: 'unsupported', attributes: [attr.mimeMediaType('document-format', format)] },
      ], `document-format ${format} not supported`);
      return;
    }
    // unsupported job attributes → reported, job still accepted (fidelity false)
    const jobGroup = msg.groups.find((g) => g.tag === 'job');
    const supportedJobAttrs = new Set(['copies', 'media', 'media-col', 'orientation-requested', 'print-color-mode', 'print-quality', 'printer-resolution', 'sides', 'print-content-optimize']);
    const unsupported = (jobGroup?.attributes ?? []).filter((a) => !supportedJobAttrs.has(a.name));
    const copies = Number(findAttr(msg, 'copies', 'job')?.values[0] ?? 1);
    if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
      this.reply(res, msg, IppStatus.clientErrorAttributesOrValuesNotSupported, [
        { tag: 'unsupported', attributes: [attr.integer('copies', copies)] },
      ]);
      return;
    }
    const status = unsupported.length ? IppStatus.successfulOkIgnoredOrSubstitutedAttributes : IppStatus.successfulOk;
    if (validateOnly) {
      this.reply(res, msg, status, unsupported.length ? [{ tag: 'unsupported', attributes: unsupported }] : []);
      return;
    }
    const doc = msg.data ?? new Uint8Array(0);
    let pages: GrayBitmap[] = [];
    let headers: unknown[] = [];
    let actual = format;
    try {
      if (format === 'application/octet-stream') {
        // auto-detect like a real printer
        const head = new TextDecoder().decode(doc.subarray(0, 8));
        if (head.startsWith('RaS2')) actual = 'image/pwg-raster';
        else if (head.startsWith('UNIRAST')) actual = 'image/urf';
        else throw new Error('unrecognised document data');
      }
      if (actual === 'image/pwg-raster') {
        const d = decodePwgRaster(doc);
        pages = d.map((p) => p.bitmap);
        headers = d.map((p) => p.header);
      } else {
        const d = decodeUrf(doc);
        pages = d.map((p) => p.bitmap);
        headers = d.map((p) => p.header);
      }
      if (pages.length === 0) throw new Error('document has no pages');
    } catch (e) {
      this.reply(res, msg, IppStatus.clientErrorDocumentFormatError, [], `cannot decode document: ${(e as Error).message}`);
      return;
    }
    const id = this.nextJobId++;
    const job: FakeJob = {
      id,
      uri: `${this.uri}/job-${id}`,
      name: String(findAttr(msg, 'job-name', 'operation')?.values[0] ?? 'Untitled'),
      user: String(findAttr(msg, 'requesting-user-name', 'operation')?.values[0] ?? 'anonymous'),
      format: actual,
      state: 3,
      stateReasons: ['job-incoming'],
      stateMessage: 'Received',
      createdAt: Date.now(),
      pages,
      pageHeaders: headers,
      operationAttributes: simplifyAttributes(msg.groups[0]!.attributes),
      jobAttributes: simplifyAttributes(jobGroup?.attributes ?? []),
      documentBytes: doc.length,
      files: [],
      document: doc,
    };
    if (this.opts.outDir) {
      if (this.opts.saveRaw) {
        const f = join(this.opts.outDir, `job-${id}.${actual === 'image/urf' ? 'urf' : 'pwg'}`);
        writeFileSync(f, doc);
        job.files.push(f);
      }
      if (this.opts.savePng) {
        pages.forEach((p, i) => {
          const f = join(this.opts.outDir!, `job-${id}-p${i + 1}.png`);
          writeFileSync(f, encodePng(p));
          job.files.push(f);
        });
      }
    }
    this.jobs.push(job);
    this.emit('job', job);
    this.finishJob(job);
    const groups: { tag: 'job' | 'unsupported'; attributes: IppAttribute[] }[] = [
      { tag: 'job', attributes: this.jobAttrs(job).slice(0, 8) },
    ];
    if (unsupported.length) groups.unshift({ tag: 'unsupported', attributes: unsupported });
    this.reply(res, msg, status, groups);
  }

  private findJob(msg: IppMessage): FakeJob | undefined {
    let id = Number(findAttr(msg, 'job-id', 'operation')?.values[0]);
    if (!Number.isFinite(id)) {
      const u = String(findAttr(msg, 'job-uri', 'operation')?.values[0] ?? '');
      id = Number(/job-(\d+)$/.exec(u)?.[1]);
    }
    return this.jobs.find((j) => j.id === id);
  }

  private getJobAttributes(res: ServerResponse, msg: IppMessage): void {
    const j = this.findJob(msg);
    if (!j) {
      this.reply(res, msg, IppStatus.clientErrorNotFound, [], 'job not found');
      return;
    }
    this.reply(res, msg, IppStatus.successfulOk, [{ tag: 'job', attributes: this.jobAttrs(j) }]);
  }

  private getJobs(res: ServerResponse, msg: IppMessage): void {
    const which = String(findAttr(msg, 'which-jobs', 'operation')?.values[0] ?? 'not-completed');
    const list = this.jobs.filter((j) => (which === 'completed' ? j.state >= 7 : j.state < 7));
    this.reply(res, msg, IppStatus.successfulOk, list.map((j) => ({ tag: 'job' as const, attributes: this.jobAttrs(j) })));
  }

  private cancelJob(res: ServerResponse, msg: IppMessage): void {
    const j = this.findJob(msg);
    if (!j) {
      this.reply(res, msg, IppStatus.clientErrorNotFound, [], 'job not found');
      return;
    }
    if (j.state >= 7) {
      this.reply(res, msg, IppStatus.clientErrorNotPossible, [], 'job already finished');
      return;
    }
    this.setJobState(j, 7, ['job-canceled-by-user'], 'Canceled');
    this.reply(res, msg, IppStatus.successfulOk, []);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

