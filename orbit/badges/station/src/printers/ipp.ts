/** Driverless IPP backend (network printers, or USB printers exposed via ipp-usb): PWG Raster / URF Print-Job. */
import {
  attr,
  chooseFormat,
  encodeDocument,
  type FetchLike,
  type IppAttribute,
  IppClient,
  IppError,
  IppStatus,
  mediaColAttr,
  parsePrinterStatus,
  type PrinterStatus,
  parseUrfSupported,
} from '@orbit/badge-core';
import { ippMediaSource, ippMediaType, type MediaProfile } from '../media.ts';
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

export function liteFromIpp(s: PrinterStatus): PrinterStatusLite {
  return {
    state: s.state,
    summary: s.summary,
    acceptingJobs: s.acceptingJobs,
    tonerPercent: s.tonerPercent,
    tonerLow: s.tonerLow,
    mediaEmpty: s.mediaEmpty,
    mediaJam: s.mediaJam,
    doorOpen: s.doorOpen,
    offline: s.offline,
    hasError: s.hasError,
    reasons: s.reasons.map((r) => r.raw),
    makeAndModel: s.makeAndModel || undefined,
    marginsMm: s.marginsMm,
    message: s.stateMessage || undefined,
    checkedAt: new Date().toISOString(),
  };
}

/** Human message for an IPP error. */
export function ippErrorToPrintError(e: unknown, uri: string): PrintError {
  if (e instanceof PrintError) return e;
  if (e instanceof IppError) {
    const retryable = e.retryable;
    let msg: string;
    switch (e.code) {
      case 'timeout':
        msg = `Printer did not answer in time (${uri}).`;
        break;
      case 'network':
        msg = `Printer not reachable at ${uri} — check it is on and on the same Wi-Fi.`;
        break;
      case 'http':
        msg = `Printer returned HTTP ${e.httpStatus}.`;
        break;
      case 'parse':
        msg = 'Printer sent an unreadable reply.';
        break;
      default:
        if (e.status === IppStatus.serverErrorBusy) msg = 'Printer is busy.';
        else if (e.status === 0x0506) msg = 'Printer is not accepting jobs right now.';
        else if (e.status === 0x040a) msg = 'Printer does not support this document format.';
        else msg = `Printer refused the job (${e.statusName ?? e.status}).`;
    }
    return new PrintError(msg, { retryable, code: e.code === 'ipp-status' ? (e.statusName ?? 'ipp-status') : e.code, cause: e });
  }
  return new PrintError(e instanceof Error ? e.message : String(e), { retryable: false, cause: e });
}

export interface IppBackendOptions {
  uri: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Send media-type from the profile (some printers reject unknown types). Default true. */
  sendMediaType?: boolean;
}

export class IppBackend implements PrintBackend {
  readonly kind = 'ipp' as const;
  readonly client: IppClient;
  private attrs: IppAttribute[] | null = null;
  private attrsAt = 0;

  private o: IppBackendOptions;

  constructor(o: IppBackendOptions) {
    this.o = o;
    this.client = new IppClient({ uri: o.uri, fetch: o.fetch, timeoutMs: o.timeoutMs ?? 8000, requestingUserName: 'orbit-station' });
  }

  private async fetchAttrs(maxAgeMs = 0): Promise<IppAttribute[]> {
    if (this.attrs && Date.now() - this.attrsAt <= maxAgeMs) return this.attrs;
    try {
      const r = await this.client.getPrinterAttributes();
      this.attrs = r.printerAttributes;
      this.attrsAt = Date.now();
      return this.attrs;
    } catch (e) {
      throw ippErrorToPrintError(e, this.o.uri);
    }
  }

  async probe(): Promise<ProbeResult> {
    const attrs = await this.fetchAttrs();
    const s = parsePrinterStatus(attrs);
    const pwgRes = attrs.find((a) => a.name === 'pwg-raster-document-resolution-supported')?.values ?? [];
    const res = new Set<number>();
    for (const v of pwgRes) if (v && typeof v === 'object' && 'kind' in v && v.kind === 'resolution') res.add(Number((v as { x: number }).x));
    const urf = attrs.find((a) => a.name === 'urf-supported')?.values.filter((v): v is string => typeof v === 'string') ?? [];
    for (const r of parseUrfSupported(urf).resolutions) res.add(r);
    return {
      name: s.name || undefined,
      makeAndModel: s.makeAndModel || undefined,
      formats: s.formats,
      resolutions: [...res].sort((a, b) => a - b),
      driverOptions: [],
      deviceId: null,
      uri: this.client.uri,
      status: liteFromIpp(s),
    };
  }

  async status(): Promise<PrinterStatusLite> {
    try {
      return liteFromIpp(parsePrinterStatus(await this.fetchAttrs()));
    } catch (e) {
      return unknownStatus(ippErrorToPrintError(e, this.o.uri).message);
    }
  }

  async renderPlan(profile: MediaProfile | null, preferDpi: number): Promise<RenderPlan> {
    const attrs = await this.fetchAttrs(60_000);
    const wanted = profile?.resolution ? Number(/(\d+)/.exec(profile.resolution)?.[1]) || preferDpi : preferDpi;
    let choice;
    try {
      choice = chooseFormat(attrs, { preferDpi: wanted });
    } catch (e) {
      throw new PrintError(`This printer does not accept PWG Raster or URF (driverless printing): ${(e as Error).message}`, { code: 'no-driverless-format' });
    }
    const m = parsePrinterStatus(attrs).marginsMm;
    return { dpi: choice.dpi, format: choice.format, marginsMm: m ? Math.max(m.top, m.right, m.bottom, m.left) : undefined };
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    const format = req.format ?? (await this.renderPlan(req.profile, req.dpi)).format!;
    const doc = encodeDocument(req.pages, {
      format,
      dpi: req.dpi,
      media: req.page.media,
      pageSizeMm: { width: req.page.width, height: req.page.height },
      mediaType: ippMediaType(req.profile?.mediaType ?? null),
    });
    const mediaCol = mediaColAttr(req.page, {
      mediaType: this.o.sendMediaType === false ? undefined : ippMediaType(req.profile?.mediaType ?? null),
      source: ippMediaSource(req.profile?.inputSlot ?? null),
    });
    try {
      const r = await this.client.printJob({
        document: doc,
        format,
        jobName: req.jobName,
        copies: req.copies > 1 ? req.copies : undefined,
        mediaCol,
        printColorMode: 'monochrome',
        extra: [attr.keyword('print-scaling', 'none')],
      });
      return { externalId: String(r.jobId) };
    } catch (e) {
      throw ippErrorToPrintError(e, this.o.uri);
    }
  }

  async jobState(externalId: string): Promise<BackendJobState> {
    try {
      const j = await this.client.getJobAttributes(Number(externalId));
      const reasons = j.reasons.filter((r) => r !== 'none');
      switch (j.state) {
        case 3:
          return { state: 'pending', reasons };
        case 4:
          return { state: 'held', reasons, message: 'Job held by the printer' };
        case 5:
          return { state: 'processing', reasons };
        case 6:
          return { state: 'held', reasons, message: 'Printer stopped' };
        case 7:
          return { state: 'canceled', reasons, message: 'Job was canceled at the printer' };
        case 8:
          return { state: 'failed', reasons, message: 'Printer aborted the job' };
        case 9:
          return { state: 'done', reasons };
        default:
          return { state: 'processing', reasons };
      }
    } catch (e) {
      if (e instanceof IppError && e.status === IppStatus.clientErrorNotFound) return { state: 'done', reasons: ['job-not-found'] };
      throw ippErrorToPrintError(e, this.o.uri);
    }
  }

  async cancel(externalId: string): Promise<void> {
    try {
      await this.client.cancelJob(Number(externalId));
    } catch {
      /* best effort */
    }
  }
}
