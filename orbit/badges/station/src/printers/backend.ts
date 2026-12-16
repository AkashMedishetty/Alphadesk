/** Print backend contract shared by the `cups`, `ipp`, `usb-direct` and `virtual` backends. */
import type { GrayBitmap, RasterFormat } from '@orbit/badge-core';
import type { DriverOption, MediaProfile } from '../media.ts';

export type BackendKind = 'cups' | 'ipp' | 'usb-direct' | 'virtual';

export const BACKEND_KINDS: readonly BackendKind[] = ['cups', 'ipp', 'usb-direct', 'virtual'];

export interface PrinterStatusLite {
  state: 'idle' | 'processing' | 'stopped' | 'unknown' | 'offline';
  /** Short human summary ("Ready", "Out of paper", "Toner low (8%)"). */
  summary: string;
  acceptingJobs: boolean;
  tonerPercent: number | null;
  tonerLow: boolean;
  mediaEmpty: boolean;
  mediaJam: boolean;
  doorOpen: boolean;
  offline: boolean;
  hasError: boolean;
  reasons: string[];
  makeAndModel?: string;
  marginsMm?: { top: number; right: number; bottom: number; left: number } | null;
  message?: string;
  checkedAt: string;
}

export interface ProbeResult {
  name?: string;
  makeAndModel?: string;
  formats: string[];
  resolutions: number[];
  driverOptions: DriverOption[];
  /** IEEE-1284 device id (raw) when known. */
  deviceId?: string | null;
  uri?: string | null;
  status: PrinterStatusLite;
}

export interface SubmitRequest {
  pages: GrayBitmap[];
  dpi: number;
  format?: RasterFormat;
  /** Physical media the pages were rendered for (mm) + PWG media name. */
  page: { width: number; height: number; media: string };
  profile: MediaProfile | null;
  copies: number;
  jobName: string;
  /** Station job id (file names / logs). */
  jobId: string;
}

export interface BackendJobState {
  state: 'pending' | 'processing' | 'held' | 'done' | 'failed' | 'canceled';
  reasons: string[];
  message?: string;
}

export interface RenderPlan {
  dpi: number;
  format?: RasterFormat;
  /** Printer's own unprintable margins (mm), used when the profile does not set one. */
  marginsMm?: number;
}

/** A print failure with a message fit for the kiosk screen. */
export class PrintError extends Error {
  readonly retryable: boolean;
  readonly code: string;
  constructor(message: string, o: { retryable?: boolean; code?: string; cause?: unknown } = {}) {
    super(message, o.cause !== undefined ? { cause: o.cause } : undefined);
    this.name = 'PrintError';
    this.retryable = o.retryable ?? false;
    this.code = o.code ?? 'print-failed';
  }
}

export interface PrintBackend {
  readonly kind: BackendKind;
  probe(): Promise<ProbeResult>;
  status(): Promise<PrinterStatusLite>;
  renderPlan(profile: MediaProfile | null, preferDpi: number): Promise<RenderPlan>;
  submit(req: SubmitRequest): Promise<{ externalId: string }>;
  jobState(externalId: string): Promise<BackendJobState>;
  cancel(externalId: string): Promise<void>;
  close?(): Promise<void>;
}

/** A human sentence for a status that blocks printing, or null when the printer can take a job. */
export function blockingProblem(s: PrinterStatusLite): { message: string; code: string } | null {
  if (s.mediaJam) return { code: 'media-jam', message: 'Paper jam — open the printer, remove the jammed sheet, then press Retry.' };
  if (s.mediaEmpty) return { code: 'media-empty', message: 'Printer is out of paper — load badge stock in the tray (or manual feed), then press Retry.' };
  if (s.doorOpen) return { code: 'door-open', message: 'Printer cover is open — close it, then press Retry.' };
  if (s.reasons.some((r) => /^(toner|marker-supply)-empty/.test(r))) return { code: 'toner-empty', message: 'Toner is empty — replace the toner cartridge, then press Retry.' };
  if (s.state === 'offline' || s.offline) return { code: 'offline', message: s.message || 'Printer is offline — check the cable / power, then press Retry.' };
  if (!s.acceptingJobs) return { code: 'not-accepting', message: 'Printer is not accepting jobs — check it is enabled, then press Retry.' };
  if (s.state === 'stopped') return { code: 'stopped', message: s.message ? `Printer stopped: ${s.message}` : 'Printer is stopped — check the printer panel, then press Retry.' };
  return null;
}

export function unknownStatus(message: string, offline = true): PrinterStatusLite {
  return {
    state: offline ? 'offline' : 'unknown',
    summary: offline ? 'Offline' : 'Unknown',
    acceptingJobs: !offline,
    tonerPercent: null,
    tonerLow: false,
    mediaEmpty: false,
    mediaJam: false,
    doorOpen: false,
    offline,
    hasError: offline,
    reasons: [],
    message,
    checkedAt: new Date().toISOString(),
  };
}
