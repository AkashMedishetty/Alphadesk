import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  choosePrinterInterface,
  decodeDeviceIdPayload,
  PANTUM_WEBUSB_FILTERS,
  WebUsbPrinterTransport,
  type UsbDeviceLike,
} from '../src/transport/webusb.ts';
import { listUsbLpPrinters, UsbLpTransport } from '../src/transport/node-lp.ts';
import { isBp2300Series, parseDeviceId, PANTUM_USB_VENDOR_ID } from '../src/transport/types.ts';
import { encodePantumJob, printPantumJob } from '../src/index.ts';

const ID = 'MFG:Pantum;CMD:GDI;MDL:BP2310 series;CLS:PRINTER;DES:Pantum BP2310 series;';

function fakeDevice(opts: { protocols?: number[]; ifaceNumber?: number; stallAt?: number; maxPerTransfer?: number } = {}) {
  const log: string[] = [];
  const received: number[] = [];
  const setups: Array<Record<string, unknown>> = [];
  let written = 0;
  const protocols = opts.protocols ?? [2];
  const dev: UsbDeviceLike = {
    vendorId: PANTUM_USB_VENDOR_ID,
    productId: 0x1234,
    opened: false,
    configuration: null,
    configurations: [
      {
        configurationValue: 1,
        interfaces: [
          {
            interfaceNumber: opts.ifaceNumber ?? 0,
            alternates: protocols.map((p, i) => ({
              alternateSetting: i,
              interfaceClass: 7,
              interfaceSubclass: 1,
              interfaceProtocol: p,
              endpoints: [
                { endpointNumber: 1, direction: 'out' as const, type: 'bulk' as const, packetSize: 512 },
                { endpointNumber: 2, direction: 'in' as const, type: 'bulk' as const, packetSize: 512 },
              ],
            })),
          },
        ],
      },
    ],
    async open() { log.push('open'); this.opened = true; },
    async close() { log.push('close'); this.opened = false; },
    async selectConfiguration(v) { log.push(`config ${v}`); this.configuration = this.configurations[0]!; },
    async claimInterface(n) { log.push(`claim ${n}`); },
    async releaseInterface(n) { log.push(`release ${n}`); },
    async selectAlternateInterface(n, a) { log.push(`alt ${n}/${a}`); },
    async controlTransferIn(setup, length) {
      setups.push({ ...setup, length });
      // Chrome checks that the low byte of wIndex names a claimed interface
      if (setup.recipient === 'interface' && (setup.index & 0xff) !== (opts.ifaceNumber ?? 0)) {
        throw new DOMException('interface not claimed', 'InvalidStateError');
      }
      if (setup.request === 0) {
        const body = new TextEncoder().encode(ID);
        const b = new Uint8Array(body.length + 2);
        b[0] = (b.length >> 8) & 0xff; b[1] = b.length & 0xff; b.set(body, 2);
        return { status: 'ok' as const, data: new DataView(b.buffer) };
      }
      return { status: 'ok' as const, data: new DataView(new Uint8Array([0x18]).buffer) };
    },
    async transferOut(ep, data) {
      const u8 = new Uint8Array((data as Uint8Array).buffer, (data as Uint8Array).byteOffset, (data as Uint8Array).byteLength);
      if (opts.stallAt !== undefined && written >= opts.stallAt) return { status: 'stall' as const, bytesWritten: 0 };
      const n = Math.min(u8.length, opts.maxPerTransfer ?? u8.length);
      for (let i = 0; i < n; i++) received.push(u8[i]!);
      written += n;
      log.push(`out ep${ep} ${n}`);
      return { status: 'ok' as const, bytesWritten: n };
    },
    async clearHalt(dir, ep) { log.push(`clearHalt ${dir} ${ep}`); },
  };
  return { dev, log, received, setups };
}

describe('WebUSB transport', () => {
  it('filters: Pantum vendor id and printer class', () => {
    expect(PANTUM_WEBUSB_FILTERS).toEqual([{ vendorId: 0x232b }, { classCode: 7 }]);
  });
  it('prefers the bidirectional printer interface over IPP-over-USB', () => {
    const { dev } = fakeDevice({ protocols: [4, 2, 1] });
    expect(choosePrinterInterface(dev)).toMatchObject({ protocol: 2, alternateSetting: 1, outEndpoint: 1, inEndpoint: 2 });
  });
  it('opens, claims, writes in chunks (handling partial transfers), reads the Device ID, closes', async () => {
    const f = fakeDevice({ maxPerTransfer: 1000 });
    const t = await WebUsbPrinterTransport.open(f.dev, { chunkSize: 4096 });
    const job = encodePantumJob([{ width: 300, height: 300, data: new Uint8Array(90000) }], { pageSize: 'A6' });
    const progress: number[] = [];
    const n = await printPantumJob(t, [{ width: 300, height: 300, data: new Uint8Array(90000) }], { pageSize: 'A6', jobTime: new Date(0) }, (s) => progress.push(s));
    expect(f.received.length).toBe(n);
    expect(n).toBeGreaterThan(job.length - 50);
    expect(progress[progress.length - 1]).toBe(n);
    const id = await t.deviceId();
    expect(id).toBe(ID);
    expect(f.setups[0]).toMatchObject({ requestType: 'class', recipient: 'interface', request: 0, value: 0, index: 0 });
    expect(isBp2300Series(parseDeviceId(id!))).toBe(true);
    expect(await t.portStatus()).toMatchObject({ paperEmpty: false, selected: true, error: false });
    await t.close();
    expect(f.log.slice(0, 3)).toEqual(['open', 'config 1', 'claim 0']);
    expect(f.log.slice(-2)).toEqual(['release 0', 'close']);
  });
  it('GET_DEVICE_ID on a non-zero interface falls back to recipient "other"', async () => {
    const f = fakeDevice({ ifaceNumber: 1 });
    const t = await WebUsbPrinterTransport.open(f.dev);
    expect(await t.deviceId()).toBe(ID);
    expect(f.setups.map((s) => [s.recipient, s.index])).toEqual([['interface', 0x100], ['other', 0x100]]);
  });
  it('reports a stall (paper out / jam) and clears the halt', async () => {
    const f = fakeDevice({ stallAt: 0 });
    const t = await WebUsbPrinterTransport.open(f.dev);
    await expect(t.write(new Uint8Array(10))).rejects.toThrow(/stalled/);
    expect(f.log).toContain('clearHalt out 1');
  });
  it('Device ID payload decoding', () => {
    expect(decodeDeviceIdPayload(new Uint8Array([0, 5, 65, 66, 67]))).toBe('ABC');
    expect(decodeDeviceIdPayload(new Uint8Array([5, 0, 65, 66, 67]))).toBe('ABC'); // little-endian length quirk
  });
});

describe('Linux usblp transport', () => {
  it('lists printers from sysfs and writes the job to the device node', async () => {
    const root = mkdtempSync(join(tmpdir(), 'usblp-'));
    const sys = join(root, 'sys');
    const devd = join(root, 'dev');
    mkdirSync(join(sys, 'lp0', 'device'), { recursive: true });
    mkdirSync(join(sys, 'lp1', 'device'), { recursive: true });
    mkdirSync(devd);
    writeFileSync(join(sys, 'lp0', 'device', 'ieee1284_id'), 'MFG:HP;MDL:LaserJet;CMD:PCL;\n');
    writeFileSync(join(sys, 'lp1', 'device', 'ieee1284_id'), ID + '\n');
    writeFileSync(join(devd, 'lp0'), '');
    writeFileSync(join(devd, 'lp1'), '');
    const list = await listUsbLpPrinters({ sysRoot: sys, devRoot: devd });
    expect(list.map((d) => [d.name, d.manufacturer, d.model])).toEqual([
      ['lp0', 'HP', 'LaserJet'],
      ['lp1', 'Pantum', 'BP2310 series'],
    ]);
    const t = await UsbLpTransport.openFirstPantum({ sysRoot: sys, devRoot: devd });
    expect(t.path).toBe(join(devd, 'lp1'));
    expect(await t.deviceId()).toBe(ID);
    const job = encodePantumJob([{ width: 10, height: 10, data: new Uint8Array(100) }], { jobTime: new Date(0) });
    await t.write(job);
    await t.close();
    expect(Buffer.from(readFileSync(join(devd, 'lp1'))).equals(Buffer.from(job))).toBe(true);
  });
  it('parses Device IDs with long keys', () => {
    const p = parseDeviceId('MANUFACTURER:Pantum;COMMAND SET:GDI,PJL;MODEL:BP2300 series;');
    expect(p).toMatchObject({ manufacturer: 'Pantum', model: 'BP2300 series', commandSet: ['GDI', 'PJL'] });
  });
});
