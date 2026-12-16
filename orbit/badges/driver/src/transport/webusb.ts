/**
 * WebUSB transport (Chrome / Edge on Android, ChromeOS, Windows, macOS, Linux).
 *
 * - `requestPantumPrinter()` must be called from a user gesture (tap). Chrome shows its device
 *   chooser filtered to Pantum's vendor id (0x232B) and to any USB printer-class device.
 *   On Android, after the chooser Android itself asks "Allow Chrome to access <printer>?" once
 *   per device/plug-in; afterwards `reconnectPantumPrinter()` finds the device without a prompt
 *   through `navigator.usb.getDevices()` (until the permission is revoked or the cable re-plugged
 *   on some Android versions).
 * - USB printer class (0x07) is not in WebUSB's protected-class list (audio, HID, mass storage,
 *   smart card, video, audio/video, wireless controller), so Chrome lets a page claim it.
 *   On desktop Linux the kernel `usblp` driver usually owns the interface first — unbind it
 *   (or blacklist usblp) before claiming; Android kernels generally have no usblp binding.
 *
 * Isomorphic file: touches `navigator.usb` only inside the request/reconnect helpers.
 */

import { PANTUM_USB_VENDOR_ID, USB_CLASS_PRINTER, type PrinterTransport, writeChunked } from './types.ts';

// Minimal structural WebUSB types (avoid a DOM-lib dependency and allow fakes in tests).
export interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize?: number;
}
export interface UsbAlternateLike {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  endpoints: UsbEndpointLike[];
}
export interface UsbInterfaceLike {
  interfaceNumber: number;
  alternates: UsbAlternateLike[];
  claimed?: boolean;
}
export interface UsbConfigurationLike {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
}
export interface UsbDeviceLike {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: UsbConfigurationLike | null;
  configurations: UsbConfigurationLike[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  releaseInterface(n: number): Promise<void>;
  selectAlternateInterface(n: number, alt: number): Promise<void>;
  controlTransferIn(
    setup: { requestType: 'standard' | 'class' | 'vendor'; recipient: 'device' | 'interface' | 'endpoint' | 'other'; request: number; value: number; index: number },
    length: number,
  ): Promise<{ data?: DataView; status: 'ok' | 'stall' | 'babble' }>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ bytesWritten: number; status: 'ok' | 'stall' | 'babble' }>;
  clearHalt(direction: 'in' | 'out', endpoint: number): Promise<void>;
}
interface UsbLike {
  requestDevice(o: { filters: Array<Record<string, number>> }): Promise<UsbDeviceLike>;
  getDevices(): Promise<UsbDeviceLike[]>;
}

/** Device chooser filters: Pantum by vendor id, or any USB printer-class interface. */
export const PANTUM_WEBUSB_FILTERS: Array<Record<string, number>> = [{ vendorId: PANTUM_USB_VENDOR_ID }, { classCode: USB_CLASS_PRINTER }];

export interface PrinterInterfaceChoice {
  configurationValue: number;
  configIndex: number;
  interfaceNumber: number;
  alternateSetting: number;
  protocol: number;
  outEndpoint: number;
  inEndpoint?: number;
  packetSize: number;
}

/**
 * Picks the printer-class interface to print through: protocol 2 (bidirectional) preferred, then
 * 1 (unidirectional); protocol 4 (IPP-over-USB) is used only if nothing else exists, because it
 * expects IPP over HTTP rather than a raw page stream.
 */
export function choosePrinterInterface(device: UsbDeviceLike): PrinterInterfaceChoice | null {
  const rank = (p: number) => (p === 2 ? 0 : p === 1 ? 1 : p === 3 ? 2 : 3);
  let best: PrinterInterfaceChoice | null = null;
  device.configurations.forEach((cfg, configIndex) => {
    for (const itf of cfg.interfaces) {
      for (const alt of itf.alternates) {
        if (alt.interfaceClass !== USB_CLASS_PRINTER) continue;
        const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
        if (!out) continue;
        const inn = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
        const c: PrinterInterfaceChoice = {
          configurationValue: cfg.configurationValue,
          configIndex,
          interfaceNumber: itf.interfaceNumber,
          alternateSetting: alt.alternateSetting,
          protocol: alt.interfaceProtocol,
          outEndpoint: out.endpointNumber,
          inEndpoint: inn?.endpointNumber,
          packetSize: out.packetSize ?? 512,
        };
        if (!best || rank(c.protocol) < rank(best.protocol)) best = c;
      }
    }
  });
  return best;
}

export class WebUsbPrinterTransport implements PrinterTransport {
  readonly device: UsbDeviceLike;
  readonly iface: PrinterInterfaceChoice;
  private readonly chunkSize: number;
  private constructor(device: UsbDeviceLike, iface: PrinterInterfaceChoice, chunkSize: number) {
    this.device = device;
    this.iface = iface;
    this.chunkSize = chunkSize;
  }

  /** Opens the device, selects the configuration and claims the printer interface. */
  static async open(device: UsbDeviceLike, opts: { chunkSize?: number } = {}): Promise<WebUsbPrinterTransport> {
    const iface = choosePrinterInterface(device);
    if (!iface) throw new Error('this USB device has no printer-class interface with a bulk-OUT endpoint');
    if (!device.opened) await device.open();
    if (!device.configuration || device.configuration.configurationValue !== iface.configurationValue) {
      await device.selectConfiguration(iface.configurationValue);
    }
    try {
      await device.claimInterface(iface.interfaceNumber);
    } catch (e) {
      throw new Error(
        `could not claim the printer interface (${(e as Error).message}). Another driver owns it — ` +
          'on desktop Linux unbind/blacklist the usblp kernel module; elsewhere close other apps using the printer.',
      );
    }
    if (iface.alternateSetting !== 0) await device.selectAlternateInterface(iface.interfaceNumber, iface.alternateSetting);
    return new WebUsbPrinterTransport(device, iface, opts.chunkSize ?? 16384);
  }

  async write(bytes: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void> {
    await writeChunked(
      bytes,
      this.chunkSize,
      async (part) => {
        let off = 0;
        while (off < part.length) {
          const view = part.subarray(off);
          const r = await this.device.transferOut(this.iface.outEndpoint, view as unknown as BufferSource);
          if (r.status === 'stall') {
            await this.device.clearHalt('out', this.iface.outEndpoint);
            throw new Error('printer stalled the bulk-OUT pipe (paper out / jam / cover open?)');
          }
          if (r.status !== 'ok') throw new Error(`USB transfer failed: ${r.status}`);
          if (r.bytesWritten <= 0) throw new Error('USB transfer wrote 0 bytes');
          off += r.bytesWritten;
        }
      },
      onProgress,
    );
  }

  /** USB printer class GET_DEVICE_ID (bmRequestType 0xA1, bRequest 0). */
  async deviceId(): Promise<string | null> {
    const setup = {
      requestType: 'class' as const,
      recipient: 'interface' as 'interface' | 'other',
      request: 0,
      value: this.iface.configIndex,
      index: (this.iface.interfaceNumber << 8) | this.iface.alternateSetting,
    };
    let r;
    try {
      r = await this.device.controlTransferIn(setup, 1024);
    } catch (e) {
      // Chrome requires the LOW byte of wIndex to name a claimed interface for recipient
      // 'interface'; the printer class puts the interface in the HIGH byte. That only works when
      // the printer interface number equals the alternate setting (true for the usual interface 0,
      // alt 0). Otherwise retry with recipient 'other' (bmRequestType 0xA3), which most printers accept.
      if (setup.index >> 8 === (setup.index & 0xff)) throw e;
      r = await this.device.controlTransferIn({ ...setup, recipient: 'other' }, 1024);
    }
    if (r.status !== 'ok' || !r.data || r.data.byteLength < 2) return null;
    return decodeDeviceIdPayload(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
  }

  /**
   * USB printer class GET_PORT_STATUS (bmRequestType 0xA1, bRequest 1): 1284 status byte.
   * bit 3 = not error, bit 4 = selected, bit 5 = paper empty. Returns null if unsupported.
   */
  async portStatus(): Promise<{ raw: number; paperEmpty: boolean; selected: boolean; error: boolean } | null> {
    const r = await this.device.controlTransferIn(
      { requestType: 'class', recipient: 'interface', request: 1, value: 0, index: this.iface.interfaceNumber },
      1,
    );
    if (r.status !== 'ok' || !r.data || r.data.byteLength < 1) return null;
    const raw = r.data.getUint8(0);
    return { raw, paperEmpty: (raw & 0x20) !== 0, selected: (raw & 0x10) !== 0, error: (raw & 0x08) === 0 };
  }

  async close(): Promise<void> {
    try {
      await this.device.releaseInterface(this.iface.interfaceNumber);
    } finally {
      await this.device.close();
    }
  }
}

/** GET_DEVICE_ID payload: 2-byte big-endian length (including itself) then the ID string. */
export function decodeDeviceIdPayload(b: Uint8Array): string {
  if (b.length < 2) return '';
  let len = (b[0]! << 8) | b[1]!;
  // a few devices send the length little-endian; accept whichever fits
  if (len > b.length || len < 2) {
    const le = b[0]! | (b[1]! << 8);
    len = le <= b.length && le >= 2 ? le : b.length;
  }
  let s = '';
  for (let i = 2; i < len; i++) s += String.fromCharCode(b[i]!);
  return s.replace(/\0+$/, '');
}

function usb(): UsbLike {
  const u = (globalThis as { navigator?: { usb?: UsbLike } }).navigator?.usb;
  if (!u) throw new Error('WebUSB is not available (needs Chrome/Edge over HTTPS or localhost)');
  return u;
}

/** Shows Chrome's USB chooser (call from a click/tap handler) and opens the chosen printer. */
export async function requestPantumPrinter(opts: { chunkSize?: number } = {}): Promise<WebUsbPrinterTransport> {
  const device = await usb().requestDevice({ filters: PANTUM_WEBUSB_FILTERS });
  return WebUsbPrinterTransport.open(device, opts);
}

/** Re-opens a previously permitted printer without a prompt; null if none is attached/permitted. */
export async function reconnectPantumPrinter(opts: { chunkSize?: number } = {}): Promise<WebUsbPrinterTransport | null> {
  const devices = await usb().getDevices();
  const d =
    devices.find((x) => x.vendorId === PANTUM_USB_VENDOR_ID && choosePrinterInterface(x)) ??
    devices.find((x) => choosePrinterInterface(x));
  return d ? WebUsbPrinterTransport.open(d, opts) : null;
}
