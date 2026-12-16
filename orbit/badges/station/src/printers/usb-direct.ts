/**
 * `usb-direct` backend: our own open Pantum BP2300/BP2310 driver (`@orbit/pantum-driver`) writing straight to the
 * Linux usblp device (`/dev/usb/lp0`). No CUPS, no Pantum binary, any CPU (arm64 Orbit OS on the tablet, a Pi, x86).
 *
 * The page stream is one-way: a job is "done" once every byte was accepted by the device. Paper-out / jam are not
 * visible through /dev/usb/lp from plain Node, so status is offline (device node gone) or idle.
 * Media profile → driver options mapping follows badges/driver/README.md "Integrating usb-direct".
 */
// Types only at the top: the driver is loaded lazily (see loadPantumDriver) so the station still boots when the
// driver package is missing (e.g. a station copied without badges/driver).
import type { MediaType, PantumJobOptions, PrinterTransport } from '@orbit/pantum-driver';
import type { UsbLpDevice } from '@orbit/pantum-driver/node';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { DriverOption, MediaProfile } from '../media.ts';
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

export const USB_DIRECT_DPI = 600;
/** The printer cannot print the outer 5 mm on any edge. */
export const USB_DIRECT_MARGIN_MM = 5;
export const USB_DIRECT_AUTO = 'usblp:auto';
export const USB_DIRECT_FORMAT = 'application/vnd.pantum-pl';

export type PantumDriver = typeof import('@orbit/pantum-driver') & typeof import('@orbit/pantum-driver/node');

let driverPromise: Promise<PantumDriver> | null = null;

/** Load `@orbit/pantum-driver` (+ its Node transport) once. Fails with a PrintError that says how to fix it. */
export function loadPantumDriver(): Promise<PantumDriver> {
  driverPromise ??= Promise.all([import('@orbit/pantum-driver'), import('@orbit/pantum-driver/node')])
    .then(([a, b]) => ({ ...a, ...b }) as PantumDriver)
    .catch((e: unknown) => {
      driverPromise = null;
      throw new PrintError(
        `The USB driver could not be loaded (${(e as Error).message}). Keep badges/driver next to the station ` +
          'and run "npm install" in badges/station (Node 22.18+ is required: it runs the TypeScript sources directly).',
        { code: 'driver-missing', cause: e },
      );
    });
  return driverPromise;
}

const PT_PER_MM = 72 / 25.4;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Custom-size limits from Pantum's PPD, in mm (74.8–218 × 147.8–360). */
export function customLimitsMm(drv: PantumDriver): { minW: number; maxW: number; minH: number; maxH: number } {
  const L = drv.CUSTOM_LIMITS_PT;
  return { minW: r1(L.minW / PT_PER_MM), maxW: r1(L.maxW / PT_PER_MM), minH: r1(L.minH / PT_PER_MM), maxH: r1(L.maxH / PT_PER_MM) };
}

/** Coded page sizes (the ones the printer knows by number) — what the editor offers. */
export function usbDirectPageSizes(drv: PantumDriver): string[] {
  return drv.NAMED_SIZES.filter((s) => s.code !== 0).map((s) => s.name);
}

/** Driver option list for the media-profile editor (same shape as a parsed `lpoptions -l`). */
export function usbDirectDriverOptions(drv: PantumDriver): DriverOption[] {
  return [
    { key: 'PageSize', label: 'Media Size', choices: [...usbDirectPageSizes(drv), 'Custom.WIDTHxHEIGHT'], default: 'A4' },
    { key: 'MediaType', label: 'Paper Type', choices: Object.keys(drv.MEDIA_TYPES), default: 'Plain' },
    { key: 'InputSlot', label: 'Paper Source', choices: ['Auto'], default: 'Auto' },
    { key: 'Resolution', label: 'Resolution', choices: ['600dpi'], default: '600dpi' },
    { key: 'Density', label: 'Print Density', choices: ['0', '2', '4'], default: '2' },
    { key: 'TonerMode', label: 'Toner Save', choices: ['False', 'True'], default: 'False' },
    { key: 'ImageRotation', label: 'Rotate 180°', choices: ['False', 'True'], default: 'False' },
    { key: 'NegativePrint', label: 'Negative Print', choices: ['False', 'True'], default: 'False' },
  ];
}

const MEDIA_TYPE_NAMES: readonly MediaType[] = ['Plain', 'Thick', 'Envelope', 'Transparency', 'Cardstock', 'Tissue', 'Label'];

const MEDIA_ALIASES: Record<string, MediaType> = {
  plain: 'Plain',
  normal: 'Plain',
  thick: 'Thick',
  heavy: 'Thick',
  heavyweight: 'Thick',
  synthetic: 'Thick',
  envelope: 'Envelope',
  transparency: 'Transparency',
  card: 'Cardstock',
  cardstock: 'Cardstock',
  thin: 'Tissue',
  tissue: 'Tissue',
  label: 'Label',
  labels: 'Label',
};

/** Profile media type → driver MediaType (Card → Cardstock, Thin → Tissue). Unknown values are an error. */
export function mapMediaType(t: string | null | undefined): MediaType {
  if (!t) return 'Plain';
  const m = MEDIA_ALIASES[t.toLowerCase().replace(/[\s_-]+/g, '')];
  if (!m) throw new PrintError(`Paper type "${t}" is not supported by the USB driver (use ${MEDIA_TYPE_NAMES.join(', ')}).`, { code: 'bad-media-type' });
  return m;
}

/** Profile darkness → driver density 0 (lighter) / 2 (normal) / 4 (darker). */
export function mapDarkness(d: string | null | undefined): 0 | 2 | 4 {
  if (!d) return 2;
  const k = d.trim().toLowerCase();
  if (['0', '1', 'light', 'lighter', 'low'].includes(k)) return 0;
  if (['4', '5', 'dark', 'darker', 'high'].includes(k)) return 4;
  return 2;
}

const truthy = (v: string | undefined) => !!v && /^(true|on|yes|1)$/i.test(v.trim());

/** Physical page (mm) → driver page size: a coded named size when the dimensions match, else custom mm. */
export function mapPageSize(drv: PantumDriver, page: { width: number; height: number }, profile: MediaProfile | null): PantumJobOptions['pageSize'] {
  const NAMED_SIZES = drv.NAMED_SIZES;
  const ps = profile?.pageSize?.trim();
  if (ps) {
    const k = ps.toLowerCase();
    if (k === 'b5') return 'ISOB5'; // station B5 = ISO 176×250; Pantum's "B5" is JIS 182×257
    const named = NAMED_SIZES.find((s) => s.code !== 0 && s.name.toLowerCase() === k);
    if (named) return named.name;
  }
  // match by size (portrait or landscape) within 1.5 mm
  const w = Math.min(page.width, page.height);
  const h = Math.max(page.width, page.height);
  const byDims = NAMED_SIZES.find((s) => s.code !== 0 && Math.abs(s.ptW / PT_PER_MM - w) <= 1.5 && Math.abs(s.ptH / PT_PER_MM - h) <= 1.5);
  if (byDims) return byDims.name;
  const L = customLimitsMm(drv);
  if (w < L.minW || w > L.maxW || h < L.minH || h > L.maxH) {
    throw new PrintError(
      `Paper ${page.width}×${page.height} mm is outside what this printer accepts (custom sizes ${L.minW}–${L.maxW} × ${L.minH}–${L.maxH} mm). ` +
        'Print smaller badges on a larger sheet (e.g. A6 or A4) instead.',
      { code: 'bad-page-size' },
    );
  }
  return { widthMm: w, heightMm: h };
}

/** MediaProfile (+ the page the bitmaps were rendered for) → PantumJobOptions. */
export function profileToPantumOptions(
  drv: PantumDriver,
  profile: MediaProfile | null,
  page: { width: number; height: number },
  copies: number,
): PantumJobOptions {
  const o = profile?.driverOptions ?? {};
  const darkness = o.Density !== undefined ? mapDarkness(o.Density) : mapDarkness(profile?.darkness);
  return {
    pageSize: mapPageSize(drv, page, profile),
    mediaType: mapMediaType(o.MediaType ?? profile?.mediaType),
    darkness,
    tonerSave: truthy(o.TonerMode) || truthy(o.TonerSave),
    rotate180: truthy(o.ImageRotation),
    negative: truthy(o.NegativePrint),
    copies: Math.max(1, Math.min(999, Math.round(copies) || 1)),
    collate: profile?.collate ?? false,
    origin: 'page',
    jobOwner: 'orbit-station',
  };
}

/** Only real usblp nodes (or the auto keyword) are accepted as a target — never an arbitrary file path. */
export function validateUsbDevicePath(uri: string, devRoot = '/dev/usb'): string {
  const s = uri.trim();
  if (s === USB_DIRECT_AUTO || s === '' || s === 'auto') return USB_DIRECT_AUTO;
  const root = resolve(devRoot);
  const abs = resolve(s);
  if (abs.startsWith(root + sep) && /^lp\d+$/.test(abs.slice(root.length + 1))) return abs;
  throw new PrintError(`Not a USB printer device: ${uri} (use ${devRoot}/lp0 or "${USB_DIRECT_AUTO}")`, { code: 'bad-device' });
}

export interface UsbDirectOptions {
  /** `/dev/usb/lpN` or `usblp:auto` (first Pantum found). */
  uri: string;
  sysRoot?: string;
  devRoot?: string;
  /** Tests: replace the transport. */
  openTransport?: (path: string) => Promise<PrinterTransport>;
}

function errnoOf(e: unknown): string | undefined {
  const c = (e as NodeJS.ErrnoException | undefined)?.code;
  return typeof c === 'string' ? c : undefined;
}

/** Human message for a device error; `written` = some bytes may already have reached the printer. */
export function usbErrorToPrintError(e: unknown, path: string, written: boolean): PrintError {
  if (e instanceof PrintError) return e;
  const code = errnoOf(e);
  const msg = e instanceof Error ? e.message : String(e);
  // Once bytes went out, never auto-retry: a resend could print the badge twice.
  const retryable = !written;
  switch (code) {
    case 'ENOENT':
    case 'ENODEV':
    case 'ENXIO':
      return new PrintError(`USB printer not connected (${path}) — check the USB cable and that the printer is on.`, { retryable, code: 'offline', cause: e });
    case 'EIO':
    case 'EPIPE':
      return new PrintError(
        written
          ? 'USB connection to the printer failed while sending. Check the cable and the printer panel; press Retry if no badge came out.'
          : 'USB connection to the printer failed — check the cable and power.',
        { retryable, code: 'usb-io', cause: e },
      );
    case 'EBUSY':
      return new PrintError('The USB printer is in use by another program (is a CUPS queue printing to it?).', { retryable, code: 'busy', cause: e });
    case 'EACCES':
    case 'EPERM':
      return new PrintError(`No permission to open ${path} — add the station user to group "lp" (sudo usermod -aG lp $USER) and restart it.`, { code: 'permission', cause: e });
    default:
      return new PrintError(`USB print failed: ${msg}`, { retryable: false, code: 'usb-error', cause: e });
  }
}

export class UsbDirectBackend implements PrintBackend {
  readonly kind = 'usb-direct' as const;
  private jobs = new Map<string, BackendJobState>();
  private seq = 0;
  private o: UsbDirectOptions;

  constructor(o: UsbDirectOptions) {
    this.o = { ...o, uri: validateUsbDevicePath(o.uri, o.devRoot) };
  }

  get uri(): string {
    return this.o.uri;
  }

  private async list(): Promise<UsbLpDevice[]> {
    const drv = await loadPantumDriver();
    return drv.listUsbLpPrinters({ sysRoot: this.o.sysRoot, devRoot: this.o.devRoot });
  }

  /** The device to use now (auto → first Pantum, else first usblp printer). */
  async resolveDevice(): Promise<UsbLpDevice | null> {
    const list = await this.list();
    if (this.o.uri === USB_DIRECT_AUTO) {
      return list.find((d) => /pantum/i.test(d.manufacturer ?? '')) ?? list[0] ?? null;
    }
    const hit = list.find((d) => resolve(d.path) === this.o.uri);
    if (hit) return hit;
    return existsSync(this.o.uri) ? { path: this.o.uri, name: this.o.uri.split(sep).pop() ?? this.o.uri, deviceId: null } : null;
  }

  async probe(): Promise<ProbeResult> {
    const drv = await loadPantumDriver();
    const dev = await this.resolveDevice();
    if (!dev) throw new PrintError('No USB printer found under /dev/usb — is the cable connected, the printer on and the usblp kernel module loaded?', { code: 'offline' });
    const id = dev.deviceId ? drv.parseDeviceId(dev.deviceId) : null;
    const makeAndModel = id ? [id.manufacturer, id.model].filter(Boolean).join(' ') || undefined : undefined;
    return {
      name: makeAndModel ? `${makeAndModel} (USB direct)` : `USB printer ${dev.name}`,
      makeAndModel,
      formats: [USB_DIRECT_FORMAT],
      resolutions: [USB_DIRECT_DPI],
      driverOptions: usbDirectDriverOptions(drv),
      deviceId: dev.deviceId,
      uri: this.o.uri,
      status: await this.status(),
    };
  }

  async status(): Promise<PrinterStatusLite> {
    let dev: UsbLpDevice | null;
    let drv: PantumDriver;
    try {
      drv = await loadPantumDriver();
      dev = await this.resolveDevice();
    } catch (e) {
      return unknownStatus((e as Error).message);
    }
    if (!dev) return unknownStatus('USB printer not connected — check the cable and that the printer is on.');
    const id = dev.deviceId ? drv.parseDeviceId(dev.deviceId) : null;
    return {
      state: 'idle',
      summary: 'Ready (USB direct)',
      acceptingJobs: true,
      tonerPercent: null,
      tonerLow: false,
      mediaEmpty: false,
      mediaJam: false,
      doorOpen: false,
      offline: false,
      hasError: false,
      reasons: [],
      makeAndModel: id ? [id.manufacturer, id.model].filter(Boolean).join(' ') || undefined : undefined,
      marginsMm: { top: USB_DIRECT_MARGIN_MM, right: USB_DIRECT_MARGIN_MM, bottom: USB_DIRECT_MARGIN_MM, left: USB_DIRECT_MARGIN_MM },
      message: `Writing to ${dev.path}. Paper / toner state is not reported over this connection.`,
      checkedAt: new Date().toISOString(),
    };
  }

  async renderPlan(): Promise<RenderPlan> {
    return { dpi: USB_DIRECT_DPI, marginsMm: USB_DIRECT_MARGIN_MM };
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    if (req.dpi !== USB_DIRECT_DPI) throw new PrintError(`The USB driver prints at ${USB_DIRECT_DPI} dpi only (got ${req.dpi}).`, { code: 'bad-dpi' });
    const drv = await loadPantumDriver();
    let bytes: Uint8Array;
    try {
      bytes = drv.encodePantumJob(req.pages, profileToPantumOptions(drv, req.profile, req.page, req.copies));
    } catch (e) {
      throw e instanceof PrintError ? e : new PrintError(`Could not prepare the print data: ${(e as Error).message}`, { code: 'encode-failed', cause: e });
    }
    const dev = await this.resolveDevice();
    if (!dev) throw new PrintError('USB printer not connected — check the cable and that the printer is on.', { retryable: true, code: 'offline' });
    let transport: PrinterTransport;
    try {
      transport = this.o.openTransport ? await this.o.openTransport(dev.path) : await drv.UsbLpTransport.open(dev.path, { sysRoot: this.o.sysRoot });
    } catch (e) {
      throw usbErrorToPrintError(e, dev.path, false);
    }
    let sent = 0;
    try {
      await transport.write(bytes, (s) => {
        sent = s;
      });
    } catch (e) {
      throw usbErrorToPrintError(e, dev.path, sent > 0);
    } finally {
      await transport.close().catch(() => undefined);
    }
    const id = `usb-${++this.seq}`;
    this.jobs.set(id, { state: 'done', reasons: [], message: `${bytes.length} bytes sent to ${dev.path}` });
    if (this.jobs.size > 200) this.jobs.delete(this.jobs.keys().next().value!);
    return { externalId: id };
  }

  async jobState(externalId: string): Promise<BackendJobState> {
    // one-way stream: once written, the printer has the whole job
    return this.jobs.get(externalId) ?? { state: 'done', reasons: ['job-not-found'] };
  }

  async cancel(): Promise<void> {
    /* nothing to cancel once written (aborting mid-stream would leave the printer waiting for the rest of a page) */
  }
}

/** Discovery helper: usblp printers with parsed Device IDs. */
export async function discoverUsbDirect(o: { sysRoot?: string; devRoot?: string } = {}): Promise<
  (UsbLpDevice & { commandSet: string[]; supported: boolean })[]
> {
  let drv: PantumDriver;
  try {
    drv = await loadPantumDriver();
  } catch {
    return [];
  }
  const list = await drv.listUsbLpPrinters(o).catch(() => [] as UsbLpDevice[]);
  return list.map((d) => {
    const id = d.deviceId ? drv.parseDeviceId(d.deviceId) : null;
    return {
      ...d,
      commandSet: id?.commandSet ?? [],
      supported: !!id && drv.isBp2300Series(id),
    };
  });
}
