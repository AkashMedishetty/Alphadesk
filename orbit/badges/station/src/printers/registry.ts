/** Configured printers (SQLite) → backend instances, status polling and discovery. */
import type { FetchLike } from '@orbit/badge-core';
import { join } from 'node:path';
import type { Db } from '../db.ts';
import { HttpError } from '../http.ts';
import type { Logger } from '../log.ts';
import type { DriverOption } from '../media.ts';
import { newId, nowIso, parseJson } from '../util.ts';
import { BACKEND_KINDS, type BackendKind, type PrintBackend, PrintError, type PrinterStatusLite } from './backend.ts';
import { CupsBackend, type CupsDiscovery, discoverCups, type Ieee1284Id, parseDeviceId } from './cups.ts';
import type { Exec } from './exec.ts';
import { IppBackend } from './ipp.ts';
import { browseIppPrinters, type DiscoveredIppPrinter, type MdnsBrowseOptions } from './mdns.ts';
import { discoverUsbDirect, USB_DIRECT_AUTO, UsbDirectBackend, validateUsbDevicePath } from './usb-direct.ts';
import { VirtualBackend } from './virtual.ts';

export interface PrinterRecord {
  id: string;
  name: string;
  backend: BackendKind;
  queue: string | null;
  uri: string | null;
  deviceId: string | null;
  device: Ieee1284Id | null;
  formats: string[];
  resolutions: number[];
  driverOptions: DriverOption[];
  lastState: string | null;
  status: PrinterStatusLite | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string;
  name: string;
  backend: string;
  queue: string | null;
  uri: string | null;
  device_id: string | null;
  formats: string | null;
  resolutions: string | null;
  driver_options: string | null;
  last_state: string | null;
  markers: string | null;
  status: string | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function fromRow(r: Row): PrinterRecord {
  return {
    id: r.id,
    name: r.name,
    backend: r.backend as BackendKind,
    queue: r.queue,
    uri: r.uri,
    deviceId: r.device_id,
    device: r.device_id ? parseDeviceId(r.device_id) : null,
    formats: parseJson<string[]>(r.formats, []),
    resolutions: parseJson<number[]>(r.resolutions, []),
    driverOptions: parseJson<DriverOption[]>(r.driver_options, []),
    lastState: r.last_state,
    status: parseJson<PrinterStatusLite | null>(r.status, null),
    isDefault: !!r.is_default,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Accept `192.168.1.50`, `192.168.1.50:631`, `ipp://…`, `ipps://…`, `http(s)://…:631/…`. */
export function normalisePrinterUri(input: string): string {
  const s = input.trim();
  if (/^(ipps?|https?):\/\//i.test(s)) {
    const u = new URL(s.replace(/^ipp(s?):/i, 'http$1:'));
    if (!u.hostname) throw new HttpError(400, 'printer URI has no host');
    return s.replace(/\/+$/, '').replace(/^(ipps?|https?):\/\/[^/]+$/i, (m) => `${m}/ipp/print`);
  }
  if (/^[A-Za-z0-9.-]+(:\d+)?$/.test(s) || /^\[[0-9a-f:]+\](:\d+)?$/i.test(s)) return `ipp://${s}/ipp/print`;
  throw new HttpError(400, `not a printer address: ${input} (use an IP, host name or ipp:// URI)`);
}

export interface PrintersOptions {
  exec: Exec;
  dataDir: string;
  fetch?: FetchLike;
  log: Logger;
  virtualPrintMs?: number;
  ippTimeoutMs?: number;
  mdns?: MdnsBrowseOptions;
  readSysDeviceIds?: () => string[];
  /** usb-direct: sysfs + device roots (defaults /sys/class/usbmisc, /dev/usb; tests point these at temp dirs). */
  usb?: { sysRoot?: string; devRoot?: string };
  onStatus?: (p: PrinterRecord) => void;
}

export class Printers {
  private backends = new Map<string, PrintBackend>();
  private poller: NodeJS.Timeout | null = null;
  private polling = false;

  private db: Db;
  private o: PrintersOptions;

  constructor(
    db: Db,
    o: PrintersOptions) {
    this.db = db;
    this.o = o;
  }

  list(): PrinterRecord[] {
    return this.db.all<Row>('SELECT * FROM printers ORDER BY is_default DESC, created_at').map(fromRow);
  }

  get(id: string): PrinterRecord | undefined {
    const r = this.db.get<Row>('SELECT * FROM printers WHERE id = ?', id);
    return r ? fromRow(r) : undefined;
  }

  require(id: string): PrinterRecord {
    const p = this.get(id);
    if (!p) throw new HttpError(404, 'printer not found');
    return p;
  }

  defaultPrinter(): PrinterRecord | undefined {
    const r = this.db.get<Row>('SELECT * FROM printers ORDER BY is_default DESC, created_at LIMIT 1');
    return r ? fromRow(r) : undefined;
  }

  get virtualOutDir(): string {
    return join(this.o.dataDir, 'virtual-printer');
  }

  backendFor(p: PrinterRecord): PrintBackend {
    let b = this.backends.get(p.id);
    if (b) return b;
    b = this.makeBackend(p.backend, { queue: p.queue, uri: p.uri });
    this.backends.set(p.id, b);
    return b;
  }

  private makeBackend(kind: BackendKind, o: { queue: string | null; uri: string | null }): PrintBackend {
    if (kind === 'ipp') {
      if (!o.uri) throw new HttpError(400, 'uri is required for an ipp printer');
      return new IppBackend({ uri: o.uri, fetch: this.o.fetch, timeoutMs: this.o.ippTimeoutMs });
    }
    if (kind === 'cups') {
      if (!o.queue) throw new HttpError(400, 'queue is required for a cups printer');
      return new CupsBackend({ queue: o.queue, exec: this.o.exec, spoolDir: join(this.o.dataDir, 'spool'), readSysDeviceIds: this.o.readSysDeviceIds });
    }
    if (kind === 'usb-direct') {
      try {
        return new UsbDirectBackend({ uri: o.uri ?? USB_DIRECT_AUTO, sysRoot: this.o.usb?.sysRoot, devRoot: this.o.usb?.devRoot });
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    }
    if (kind === 'virtual') return new VirtualBackend({ outDir: this.virtualOutDir, printMs: this.o.virtualPrintMs });
    throw new HttpError(400, `unknown backend ${String(kind)} (${BACKEND_KINDS.join(', ')})`);
  }

  /** Add a printer after probing it (capabilities, driver options, device id, status). */
  async add(body: Record<string, unknown>): Promise<PrinterRecord> {
    const kind = body.backend as BackendKind;
    if (!BACKEND_KINDS.includes(kind)) throw new HttpError(400, `backend must be one of ${BACKEND_KINDS.join(', ')}`);
    const queue = kind === 'cups' ? String(body.queue ?? '').trim() : null;
    if (kind === 'cups' && !queue) throw new HttpError(400, 'queue is required for a cups printer');
    let uri: string | null = null;
    if (kind === 'ipp') uri = normalisePrinterUri(String(body.uri ?? body.address ?? ''));
    else if (kind === 'usb-direct') {
      try {
        uri = validateUsbDevicePath(String(body.uri ?? body.device ?? USB_DIRECT_AUTO), this.o.usb?.devRoot);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
    }
    const backend = this.makeBackend(kind, { queue, uri });
    let probe;
    try {
      probe = await backend.probe();
    } catch (e) {
      if (body.skipProbe !== true) {
        const msg = e instanceof PrintError ? e.message : (e as Error).message;
        throw new HttpError(422, `Could not reach the printer: ${msg}`);
      }
      probe = null;
    }
    const id = newId();
    const now = nowIso();
    const name =
      (typeof body.name === 'string' && body.name.trim().slice(0, 80)) ||
      probe?.makeAndModel ||
      probe?.name ||
      (kind === 'virtual' ? 'Virtual printer (PNG)' : (queue ?? uri ?? 'Printer'));
    const first = this.db.get('SELECT 1 FROM printers WHERE backend != ?', 'virtual') === undefined && kind !== 'virtual';
    const makeDefault = body.makeDefault === true || body.isDefault === true || first || this.list().length === 0;
    this.db.tx(() => {
      if (makeDefault) this.db.run('UPDATE printers SET is_default = 0');
      this.db.run(
        `INSERT INTO printers(id, name, backend, queue, uri, device_id, formats, resolutions, driver_options, last_state, markers, status, is_default, created_at, updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id,
        name,
        kind,
        queue,
        uri ?? probe?.uri ?? null,
        probe?.deviceId ?? null,
        JSON.stringify(probe?.formats ?? []),
        JSON.stringify(probe?.resolutions ?? []),
        JSON.stringify(probe?.driverOptions ?? []),
        probe?.status.state ?? null,
        JSON.stringify(probe ? { tonerPercent: probe.status.tonerPercent } : null),
        probe ? JSON.stringify(probe.status) : null,
        makeDefault ? 1 : 0,
        now,
        now,
      );
    });
    // the probe-time backend is reused (it has warm caches)
    this.backends.set(id, backend);
    this.o.log.info('printer added', { id, backend: kind, name });
    return this.require(id);
  }

  /** Create the rehearsal printer on first run so the station is usable out of the box. */
  ensureVirtual(): PrinterRecord {
    const v = this.db.get<Row>("SELECT * FROM printers WHERE backend = 'virtual' LIMIT 1");
    if (v) return fromRow(v);
    const id = newId();
    const now = nowIso();
    const isFirst = this.list().length === 0;
    this.db.run(
      `INSERT INTO printers(id, name, backend, queue, uri, formats, resolutions, driver_options, is_default, created_at, updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      'Virtual printer (PNG, rehearsal)',
      'virtual',
      null,
      `file://${this.virtualOutDir}`,
      '["image/png"]',
      '[150,300,600]',
      '[]',
      isFirst ? 1 : 0,
      now,
      now,
    );
    return this.require(id);
  }

  update(id: string, body: Record<string, unknown>): PrinterRecord {
    const p = this.require(id);
    this.db.tx(() => {
      if (typeof body.name === 'string' && body.name.trim()) this.db.run('UPDATE printers SET name = ?, updated_at = ? WHERE id = ?', body.name.trim().slice(0, 80), nowIso(), id);
      if (body.isDefault === true || body.makeDefault === true) {
        this.db.run('UPDATE printers SET is_default = 0');
        this.db.run('UPDATE printers SET is_default = 1, updated_at = ? WHERE id = ?', nowIso(), id);
      }
      if (p.backend === 'ipp' && typeof body.uri === 'string' && body.uri.trim()) {
        this.db.run('UPDATE printers SET uri = ?, updated_at = ? WHERE id = ?', normalisePrinterUri(body.uri), nowIso(), id);
        this.backends.delete(id);
      }
      if (p.backend === 'usb-direct' && typeof body.uri === 'string' && body.uri.trim()) {
        let dev: string;
        try {
          dev = validateUsbDevicePath(body.uri, this.o.usb?.devRoot);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        this.db.run('UPDATE printers SET uri = ?, updated_at = ? WHERE id = ?', dev, nowIso(), id);
        this.backends.delete(id);
      }
    });
    return this.require(id);
  }

  remove(id: string): boolean {
    const p = this.require(id);
    this.backends.delete(id);
    this.db.run('DELETE FROM printers WHERE id = ?', id);
    if (p.isDefault) {
      const next = this.db.get<{ id: string }>("SELECT id FROM printers ORDER BY backend = 'virtual', created_at LIMIT 1");
      if (next) this.db.run('UPDATE printers SET is_default = 1 WHERE id = ?', next.id);
    }
    return true;
  }

  /** Re-read capabilities + driver options (e.g. after changing the PPD). */
  async reprobe(id: string): Promise<PrinterRecord> {
    const p = this.require(id);
    const probe = await this.backendFor(p).probe();
    this.db.run(
      'UPDATE printers SET formats = ?, resolutions = ?, driver_options = ?, device_id = COALESCE(?, device_id), status = ?, last_state = ?, updated_at = ? WHERE id = ?',
      JSON.stringify(probe.formats),
      JSON.stringify(probe.resolutions),
      JSON.stringify(probe.driverOptions),
      probe.deviceId ?? null,
      JSON.stringify(probe.status),
      probe.status.state,
      nowIso(),
      id,
    );
    return this.require(id);
  }

  async refreshStatus(id: string): Promise<PrinterRecord> {
    const p = this.require(id);
    let status: PrinterStatusLite;
    try {
      status = await this.backendFor(p).status();
    } catch (e) {
      status = {
        state: 'offline',
        summary: 'Offline',
        acceptingJobs: false,
        tonerPercent: null,
        tonerLow: false,
        mediaEmpty: false,
        mediaJam: false,
        doorOpen: false,
        offline: true,
        hasError: true,
        reasons: [],
        message: (e as Error).message,
        checkedAt: nowIso(),
      };
    }
    this.db.run(
      'UPDATE printers SET status = ?, last_state = ?, markers = ? WHERE id = ?',
      JSON.stringify(status),
      status.state,
      JSON.stringify({ tonerPercent: status.tonerPercent, tonerLow: status.tonerLow }),
      id,
    );
    const rec = this.require(id);
    const changed = JSON.stringify({ ...p.status, checkedAt: 0 }) !== JSON.stringify({ ...status, checkedAt: 0 });
    if (changed) this.o.onStatus?.(rec);
    return rec;
  }

  async refreshAll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const p of this.list()) {
        try {
          await this.refreshStatus(p.id);
        } catch (e) {
          this.o.log.warn('printer status failed', { id: p.id, error: (e as Error).message });
        }
      }
    } finally {
      this.polling = false;
    }
  }

  startPolling(intervalMs = 30_000): void {
    this.stopPolling();
    void this.refreshAll();
    this.poller = setInterval(() => void this.refreshAll(), intervalMs);
    this.poller.unref();
  }

  stopPolling(): void {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
  }

  /** CUPS queues + USB devices (lpinfo) + usblp devices for usb-direct + mDNS IPP printers, in parallel. */
  async discover(o: { mdnsTimeoutMs?: number } = {}): Promise<{
    cups: CupsDiscovery;
    usbDirect: Awaited<ReturnType<typeof discoverUsbDirect>>;
    mdns: DiscoveredIppPrinter[];
    configured: { id: string; backend: BackendKind; queue: string | null; uri: string | null }[];
    recommendation: string;
  }> {
    const [cups, usbDirect, mdns] = await Promise.all([
      discoverCups(this.o.exec, this.o.readSysDeviceIds).catch((e) => ({ available: false, queues: [], usbDevices: [], error: (e as Error).message }) as CupsDiscovery),
      discoverUsbDirect(this.o.usb),
      browseIppPrinters({ ...this.o.mdns, timeoutMs: o.mdnsTimeoutMs ?? this.o.mdns?.timeoutMs ?? 3000 }).catch(() => [] as DiscoveredIppPrinter[]),
    ]);
    const configured = this.list().map((p) => ({ id: p.id, backend: p.backend, queue: p.queue, uri: p.uri }));
    let recommendation: string;
    const pantumQueue = cups.queues.find((q) => q.pantum || q.usb);
    const usbNoQueue = cups.usbDevices.find((d) => !d.hasQueue);
    const direct = usbDirect.find((d) => d.supported);
    if (direct)
      recommendation = `Use backend usb-direct with ${direct.path} (${direct.model ?? 'Pantum'}) — our own driver, no CUPS needed.${
        pantumQueue ? ` Do not also print to it through the CUPS queue "${pantumQueue.queue}".` : ''
      }`;
    else if (pantumQueue) recommendation = `Use the CUPS queue "${pantumQueue.queue}" (backend cups) — silent printing with all driver settings.`;
    else if (usbNoQueue)
      recommendation = usbNoQueue.id?.driverlessHint
        ? `USB printer ${usbNoQueue.makeAndModel ?? usbNoQueue.uri} advertises a driverless command set — create a CUPS queue with model "everywhere" or use ipp-usb + the ipp backend.`
        : `USB printer ${usbNoQueue.makeAndModel ?? usbNoQueue.uri} has no CUPS queue — install Pantum's driver, then run: ${usbNoQueue.setupCommand}`;
    else if (mdns.length) recommendation = `Network printer ${mdns[0]!.name} found — add it with backend ipp (driverless).`;
    else if (!cups.available) recommendation = 'No CUPS on this station and no network printers found. On Android use the kiosk print-dialog path, or run the station on an x86 box with CUPS + Pantum driver.';
    else recommendation = 'No printers found. Check the USB cable / power, or add a printer by IP address.';
    return { cups, usbDirect, mdns, configured, recommendation };
  }
}
