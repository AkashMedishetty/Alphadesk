/**
 * Minimal IPP client over HTTP using an injected `fetch` (browser, Node 18+, Termux). Isomorphic.
 */
import {
  type IppAttribute,
  type IppMessage,
  type SimpleObject,
  IppOp,
  attr,
  decodeIpp,
  encodeIpp,
  findGroup,
  isSuccess,
  simplifyAttributes,
  statusName,
} from './ipp.ts';
import { jobStateName, isJobTerminal } from './printer.ts';

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  statusText?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: Uint8Array; signal?: AbortSignal },
) => Promise<FetchResponseLike>;

export interface IppClientOptions {
  /** ipp://host[:port]/path, ipps://…, or http(s)://host:port/path. */
  uri: string;
  fetch?: FetchLike;
  /** Per-request timeout (ms). Default 15000. Print-Job uses max(timeout, 60000). */
  timeoutMs?: number;
  requestingUserName?: string;
  /** IPP version to send. Default 2.0 (falls back to 1.1 on server-error-version-not-supported). */
  version?: [number, number];
}

export class IppError extends Error {
  readonly status?: number;
  readonly statusName?: string;
  readonly httpStatus?: number;
  readonly code: 'ipp-status' | 'http' | 'timeout' | 'network' | 'parse';
  readonly response?: IppMessage;
  constructor(
    message: string,
    init: { code: IppError['code']; status?: number; httpStatus?: number; response?: IppMessage; cause?: unknown },
  ) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = 'IppError';
    this.code = init.code;
    this.status = init.status;
    this.statusName = init.status !== undefined ? statusName(init.status) : undefined;
    this.httpStatus = init.httpStatus;
    this.response = init.response;
  }
  /** Worth retrying later (busy, temporary, timeouts, network). */
  get retryable(): boolean {
    if (this.code === 'timeout' || this.code === 'network') return true;
    if (this.code === 'http') return (this.httpStatus ?? 0) >= 500 || this.httpStatus === 429;
    return this.status === 0x0507 || this.status === 0x0505 || this.status === 0x0502 || this.status === 0x0506;
  }
}

/** Convert ipp(s):// to http(s)://, defaulting to port 631. */
export function ippUriToHttp(uri: string): string {
  const m = /^(ipps?|https?):\/\/([^/]+)(\/.*)?$/i.exec(uri.trim());
  if (!m) throw new Error(`invalid printer URI: ${uri}`);
  const scheme = m[1]!.toLowerCase();
  let host = m[2]!;
  const path = m[3] ?? '/ipp/print';
  const hasPort = /:\d+$/.test(host) && !/^\[[^\]]+\]$/.test(host);
  if (scheme === 'ipp' || scheme === 'ipps') {
    if (!hasPort) host += ':631';
    return `${scheme === 'ipps' ? 'https' : 'http'}://${host}${path}`;
  }
  return `${scheme}://${host}${path}`;
}

/** Canonical ipp:// form for the printer-uri attribute. */
export function toIppUri(uri: string): string {
  const m = /^(ipps?|https?):\/\/([^/]+)(\/.*)?$/i.exec(uri.trim());
  if (!m) throw new Error(`invalid printer URI: ${uri}`);
  const scheme = m[1]!.toLowerCase();
  const s = scheme === 'https' || scheme === 'ipps' ? 'ipps' : 'ipp';
  return `${s}://${m[2]}${m[3] ?? '/ipp/print'}`;
}

export interface IppResult {
  status: number;
  statusName: string;
  ok: boolean;
  message: IppMessage;
  operation: SimpleObject;
  printer: SimpleObject;
  job: SimpleObject;
  /** Raw printer-group attributes (for chooseFormat / parsePrinterStatus). */
  printerAttributes: IppAttribute[];
  unsupported: SimpleObject;
}

export interface PrintJobRequest {
  document: Uint8Array;
  format: string;
  jobName?: string;
  copies?: number;
  /** PWG media keyword (e.g. iso_a6_105x148mm). Ignored if mediaCol is given. */
  media?: string;
  mediaCol?: IppAttribute;
  /** 3 draft, 4 normal, 5 high */
  printQuality?: 3 | 4 | 5;
  sides?: 'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge';
  printColorMode?: 'monochrome' | 'color' | 'auto';
  orientation?: 3 | 4 | 5 | 6;
  printContentOptimize?: string;
  requestingUserName?: string;
  /** Extra job-template attributes. */
  extra?: IppAttribute[];
}

export interface PrintJobResult {
  jobId: number;
  jobUri: string;
  jobState: number;
  jobStateName: string;
  jobStateReasons: string[];
  status: number;
  statusName: string;
}

export interface JobStatus {
  jobId: number;
  state: number;
  stateName: string;
  reasons: string[];
  terminal: boolean;
  impressionsCompleted?: number;
  name?: string;
}

const asStrings = (v: unknown): string[] =>
  v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)];

export class IppClient {
  readonly uri: string;
  readonly httpUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly timeoutMs: number;
  private readonly user: string;
  private version: [number, number];
  private reqId = 1;

  constructor(o: IppClientOptions) {
    this.uri = toIppUri(o.uri);
    this.httpUrl = ippUriToHttp(o.uri);
    const f = o.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
    if (!f) throw new Error('IppClient: no fetch implementation');
    this.fetchFn = f;
    this.timeoutMs = o.timeoutMs ?? 15000;
    this.user = o.requestingUserName ?? 'orbit-badges';
    this.version = o.version ?? [2, 0];
  }

  private baseOps(extra: IppAttribute[] = []): IppAttribute[] {
    return [
      attr.charset('attributes-charset', 'utf-8'),
      attr.naturalLanguage('attributes-natural-language', 'en'),
      attr.uri('printer-uri', this.uri),
      ...extra,
    ];
  }

  /** Send one IPP request; throws IppError on transport errors and (by default) on IPP error status. */
  async request(
    op: number,
    groups: { operation?: IppAttribute[]; job?: IppAttribute[] },
    data?: Uint8Array,
    o: { timeoutMs?: number; throwOnError?: boolean } = {},
  ): Promise<IppResult> {
    const send = async (version: [number, number]): Promise<IppMessage> => {
      const msg: IppMessage = {
        version,
        code: op,
        requestId: this.reqId++,
        groups: [
          { tag: 'operation', attributes: this.baseOps(groups.operation) },
          ...(groups.job?.length ? [{ tag: 'job' as const, attributes: groups.job }] : []),
        ],
        data,
      };
      const body = encodeIpp(msg);
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      const timeout = o.timeoutMs ?? this.timeoutMs;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl?.abort();
      }, timeout);
      let res: FetchResponseLike;
      let buf: ArrayBuffer;
      try {
        res = await this.fetchFn(this.httpUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/ipp', Accept: 'application/ipp' },
          body,
          signal: ctrl?.signal,
        });
        buf = await res.arrayBuffer();
      } catch (e) {
        if (timedOut) throw new IppError(`IPP request timed out after ${timeout} ms (${this.httpUrl})`, { code: 'timeout', cause: e });
        throw new IppError(`cannot reach printer at ${this.httpUrl}: ${(e as Error).message}`, { code: 'network', cause: e });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new IppError(`printer HTTP ${res.status} ${res.statusText ?? ''}`.trim(), { code: 'http', httpStatus: res.status });
      try {
        return decodeIpp(new Uint8Array(buf));
      } catch (e) {
        throw new IppError(`invalid IPP response: ${(e as Error).message}`, { code: 'parse', cause: e });
      }
    };
    let resp = await send(this.version);
    if (resp.code === 0x0503 && this.version[0] === 2) {
      this.version = [1, 1];
      resp = await send(this.version);
    }
    const result: IppResult = {
      status: resp.code,
      statusName: statusName(resp.code),
      ok: isSuccess(resp.code),
      message: resp,
      operation: simplifyAttributes(findGroup(resp, 'operation')?.attributes ?? []),
      printer: simplifyAttributes(findGroup(resp, 'printer')?.attributes ?? []),
      job: simplifyAttributes(findGroup(resp, 'job')?.attributes ?? []),
      printerAttributes: findGroup(resp, 'printer')?.attributes ?? [],
      unsupported: simplifyAttributes(findGroup(resp, 'unsupported')?.attributes ?? []),
    };
    if (!result.ok && (o.throwOnError ?? true)) {
      const msgText = result.operation['status-message'];
      throw new IppError(`${result.statusName}${msgText ? `: ${String(msgText)}` : ''}`, {
        code: 'ipp-status',
        status: resp.code,
        response: resp,
      });
    }
    return result;
  }

  getPrinterAttributes(requested: string[] = ['all', 'media-col-database']): Promise<IppResult> {
    return this.request(IppOp.GetPrinterAttributes, {
      operation: [attr.name('requesting-user-name', this.user), attr.keyword('requested-attributes', ...requested)],
    });
  }

  async printJob(r: PrintJobRequest): Promise<PrintJobResult> {
    const op: IppAttribute[] = [
      attr.name('requesting-user-name', r.requestingUserName ?? this.user),
      attr.name('job-name', r.jobName ?? 'Badge'),
      attr.mimeMediaType('document-format', r.format),
    ];
    const job: IppAttribute[] = [];
    if (r.copies && r.copies > 1) job.push(attr.integer('copies', r.copies));
    if (r.mediaCol) job.push(r.mediaCol);
    else if (r.media) job.push(attr.keyword('media', r.media));
    if (r.printQuality) job.push(attr.enum('print-quality', r.printQuality));
    if (r.sides) job.push(attr.keyword('sides', r.sides));
    if (r.printColorMode) job.push(attr.keyword('print-color-mode', r.printColorMode));
    if (r.orientation) job.push(attr.enum('orientation-requested', r.orientation));
    if (r.printContentOptimize) job.push(attr.keyword('print-content-optimize', r.printContentOptimize));
    if (r.extra) job.push(...r.extra);
    const res = await this.request(IppOp.PrintJob, { operation: op, job }, r.document, {
      timeoutMs: Math.max(this.timeoutMs, 60000),
    });
    const jobId = Number(res.job['job-id']);
    if (!Number.isFinite(jobId)) throw new IppError('Print-Job response has no job-id', { code: 'parse', response: res.message });
    const state = Number(res.job['job-state'] ?? 3);
    return {
      jobId,
      jobUri: String(res.job['job-uri'] ?? ''),
      jobState: state,
      jobStateName: jobStateName(state),
      jobStateReasons: asStrings(res.job['job-state-reasons']),
      status: res.status,
      statusName: res.statusName,
    };
  }

  async getJobAttributes(jobId: number): Promise<JobStatus> {
    const res = await this.request(IppOp.GetJobAttributes, {
      operation: [
        attr.integer('job-id', jobId),
        attr.name('requesting-user-name', this.user),
        attr.keyword('requested-attributes', 'job-id', 'job-state', 'job-state-reasons', 'job-name', 'job-impressions-completed'),
      ],
    });
    const state = Number(res.job['job-state'] ?? 0);
    const impressions = res.job['job-impressions-completed'];
    return {
      jobId,
      state,
      stateName: jobStateName(state),
      reasons: asStrings(res.job['job-state-reasons']),
      terminal: isJobTerminal(state),
      impressionsCompleted: typeof impressions === 'number' ? impressions : undefined,
      name: res.job['job-name'] !== undefined ? String(res.job['job-name']) : undefined,
    };
  }

  async cancelJob(jobId: number): Promise<IppResult> {
    return this.request(IppOp.CancelJob, {
      operation: [attr.integer('job-id', jobId), attr.name('requesting-user-name', this.user)],
    });
  }

  /** Poll Get-Job-Attributes until the job reaches a terminal state (or timeout). */
  async waitForJob(
    jobId: number,
    o: { timeoutMs?: number; intervalMs?: number; onUpdate?: (s: JobStatus) => void; signal?: AbortSignal } = {},
  ): Promise<JobStatus> {
    const deadline = Date.now() + (o.timeoutMs ?? 120000);
    let last: JobStatus | null = null;
    for (;;) {
      const s = await this.getJobAttributes(jobId);
      if (!last || last.state !== s.state || last.reasons.join() !== s.reasons.join()) o.onUpdate?.(s);
      last = s;
      if (s.terminal) return s;
      if (Date.now() > deadline) return s;
      if (o.signal?.aborted) return s;
      await new Promise((r) => setTimeout(r, o.intervalMs ?? 1000));
    }
  }
}
