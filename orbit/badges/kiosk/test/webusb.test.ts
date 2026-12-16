/**
 * usb-direct print path against a mocked WebUSB Pantum BP2310: Chrome's chooser → claim the printer
 * interface → GET_DEVICE_ID → GET_PORT_STATUS before each job → bulk-OUT write of the encoded job.
 * The bytes the fake printer receives are decoded with the driver's own decoder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePantumJob } from '@orbit/pantum-driver';
import type { UsbDeviceLike } from '@orbit/pantum-driver/webusb';
import { getBuiltinTemplate, renderBadge } from '../../core/src/index.ts';
import { loadDefaultFonts } from '../../core/src/node/index.ts';
import { buildPantumJob } from '../src/lib/pantum-job.ts';
import { blankProfile } from '../src/lib/printer-info.ts';
import { usbPrinter } from '../src/lib/usb-direct.svelte.ts';

const DEVICE_ID = 'MFG:Pantum;CMD:GDI;MDL:BP2310 series;CLS:PRINTER;DES:Pantum BP2310 series;';

/** A fake Pantum BP2310 as Chrome's WebUSB exposes it (vendor 0x232b, printer class 7/1/2). */
function fakePantum() {
  const state = { portStatus: 0x18 /* selected, no error */, stall: false, received: [] as number[], log: [] as string[] };
  const dev: UsbDeviceLike = {
    vendorId: 0x232b,
    productId: 0x0012,
    opened: false,
    configuration: null,
    configurations: [
      {
        configurationValue: 1,
        interfaces: [
          {
            interfaceNumber: 0,
            alternates: [
              {
                alternateSetting: 0,
                interfaceClass: 7,
                interfaceSubclass: 1,
                interfaceProtocol: 2,
                endpoints: [
                  { endpointNumber: 1, direction: 'out' as const, type: 'bulk' as const, packetSize: 512 },
                  { endpointNumber: 2, direction: 'in' as const, type: 'bulk' as const, packetSize: 512 },
                ],
              },
            ],
          },
        ],
      },
    ],
    async open() { state.log.push('open'); this.opened = true; },
    async close() { state.log.push('close'); this.opened = false; },
    async selectConfiguration() { this.configuration = this.configurations[0]!; },
    async claimInterface(n) { state.log.push(`claim ${n}`); },
    async releaseInterface(n) { state.log.push(`release ${n}`); },
    async selectAlternateInterface() {},
    async controlTransferIn(setup) {
      if (setup.request === 0) {
        const body = new TextEncoder().encode(DEVICE_ID);
        const b = new Uint8Array(body.length + 2);
        b[0] = (b.length >> 8) & 0xff;
        b[1] = b.length & 0xff;
        b.set(body, 2);
        return { status: 'ok' as const, data: new DataView(b.buffer) };
      }
      return { status: 'ok' as const, data: new DataView(new Uint8Array([state.portStatus]).buffer) };
    },
    async transferOut(_ep, data) {
      const u8 = data as Uint8Array;
      if (state.stall) return { status: 'stall' as const, bytesWritten: 0 };
      const n = Math.min(u8.byteLength, 64 * 1024); // the printer accepts at most 64 KiB per transfer
      for (let i = 0; i < n; i++) state.received.push(u8[i]!);
      return { status: 'ok' as const, bytesWritten: n };
    },
    async clearHalt() { state.log.push('clearHalt'); },
  };
  return { dev, state };
}

class FakeUsb extends EventTarget {
  permitted: UsbDeviceLike[] = [];
  chooserPick: UsbDeviceLike | null = null;
  lastFilters: unknown = null;
  async requestDevice(o: { filters: unknown }) {
    this.lastFilters = o.filters;
    if (!this.chooserPick) throw new DOMException('No device selected.', 'NotFoundError');
    this.permitted.push(this.chooserPick);
    return this.chooserPick;
  }
  async getDevices() {
    return this.permitted;
  }
}

const usb = new FakeUsb();
const g = globalThis as unknown as { navigator: Navigator; isSecureContext?: boolean };
let prevSecure: boolean | undefined;

beforeAll(() => {
  Object.defineProperty(g.navigator, 'usb', { value: usb, configurable: true });
  prevSecure = g.isSecureContext;
  g.isSecureContext = true;
});
afterAll(() => {
  delete (g.navigator as unknown as Record<string, unknown>).usb;
  g.isSecureContext = prevSecure;
});

describe('usb-direct on a mocked WebUSB BP2310', () => {
  const printer = fakePantum();

  it('explains a cancelled chooser', async () => {
    expect(await usbPrinter.connect()).toBe(false);
    expect(usbPrinter.lastError).toBe('No printer was chosen.');
    expect(usbPrinter.connected).toBe(false);
  });

  it('connects through the chooser, claims the printer interface and reads the IEEE-1284 id', async () => {
    usb.chooserPick = printer.dev;
    expect(await usbPrinter.connect()).toBe(true);
    expect(usb.lastFilters).toEqual([{ vendorId: 0x232b }, { classCode: 7 }]);
    expect(usbPrinter.connected).toBe(true);
    expect(usbPrinter.deviceId).toBe(DEVICE_ID);
    expect(usbPrinter.model).toBe('BP2310 series');
    expect(printer.state.log).toContain('claim 0');
  });

  it('writes a rendered A6 badge; the printer receives exactly the encoded Pantum job', async () => {
    const fonts = await loadDefaultFonts();
    const page = renderBadge(getBuiltinTemplate('a6-portrait')!, { code: 'ORB-0007', first: 'Meera', last: 'Iyer', company: 'Lotus Events', category: 'SPEAKER' }, { fonts, dpi: 600, printerMarginMm: 5 });
    const { job } = buildPantumJob(page, { width: 105, height: 148 }, { ...blankProfile(), name: 'A6 card', pageSize: 'A6', mediaType: 'Card', darkness: '4' });
    const progress: number[] = [];
    await usbPrinter.write(job, (f) => progress.push(f));
    expect(printer.state.received.length).toBe(job.length);
    expect(Uint8Array.from(printer.state.received)).toEqual(job);
    expect(progress.at(-1)).toBe(1);
    const d = decodePantumJob(Uint8Array.from(printer.state.received));
    expect(d.pages).toHaveLength(1);
    expect(d.pages[0]).toMatchObject({ paperCode: 0x13, mediaTypeCode: 4 });
    expect(d.unknownBytes).toBe(0);
    expect(usbPrinter.busy).toBe(false);
  }, 30000);

  it('refuses to send while the port status says paper empty, then prints once paper is loaded', async () => {
    const job = new Uint8Array([1, 2, 3]);
    printer.state.received.length = 0;
    printer.state.portStatus = 0x38; // paper empty
    await expect(usbPrinter.write(job)).rejects.toThrow('Out of paper — load paper to continue');
    expect(printer.state.received).toHaveLength(0);
    printer.state.portStatus = 0x18;
    await usbPrinter.write(job);
    expect(printer.state.received).toEqual([1, 2, 3]);
  });

  it('turns a stalled bulk pipe into a staff-friendly error and clears the halt', async () => {
    printer.state.stall = true;
    try {
      await expect(usbPrinter.write(new Uint8Array(10))).rejects.toThrow(/check the paper, a jam and the cover/);
    } finally {
      printer.state.stall = false;
    }
    expect(printer.state.log).toContain('clearHalt');
    expect(usbPrinter.connected).toBe(true); // a stall is not an unplug: Retry reuses the session
  });

  it('drops the session on unplug and silently re-opens the permitted printer for the next job', async () => {
    usb.dispatchEvent(new Event('disconnect'));
    expect(usbPrinter.connected).toBe(false);
    expect(usbPrinter.lastError).toBe('USB printer disconnected');
    printer.state.received.length = 0;
    await usbPrinter.write(new Uint8Array([9, 9]));
    expect(usbPrinter.connected).toBe(true);
    expect(printer.state.received).toEqual([9, 9]);
    await usbPrinter.disconnect();
    expect(printer.state.log.slice(-2)).toEqual(['release 0', 'close']);
  });
});
