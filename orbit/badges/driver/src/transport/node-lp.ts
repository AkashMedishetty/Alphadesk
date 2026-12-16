/**
 * Node transport for Linux: writes the job to the kernel usblp character device (/dev/usb/lpN)
 * and reads the IEEE-1284 Device ID from sysfs. Works on Orbit OS / Raspberry Pi / any Linux
 * (x86 or ARM) without CUPS and without Pantum's x86-only driver.
 *
 * Permissions: /dev/usb/lp* is normally root:lp 0660 — run the station as a member of group `lp`.
 * If CUPS is installed, its usb backend may hold the printer; stop the CUPS queue (or cupsd)
 * while printing this way.
 */

import { open, readdir, readFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDeviceId, type PrinterTransport, writeChunked } from './types.ts';

export interface UsbLpDevice {
  /** e.g. /dev/usb/lp0 */
  path: string;
  /** e.g. lp0 */
  name: string;
  deviceId: string | null;
  manufacturer?: string;
  model?: string;
}

const SYS_USBMISC = '/sys/class/usbmisc';

/** Reads the IEEE-1284 ID the usblp driver exposes in sysfs. */
export async function readSysfsDeviceId(name: string, sysRoot = SYS_USBMISC): Promise<string | null> {
  try {
    return (await readFile(join(sysRoot, name, 'device', 'ieee1284_id'), 'latin1')).trim() || null;
  } catch {
    return null;
  }
}

/** Lists usblp printers (/dev/usb/lp*) with their Device IDs. */
export async function listUsbLpPrinters(opts: { sysRoot?: string; devRoot?: string } = {}): Promise<UsbLpDevice[]> {
  const sysRoot = opts.sysRoot ?? SYS_USBMISC;
  const devRoot = opts.devRoot ?? '/dev/usb';
  let names: string[];
  try {
    names = (await readdir(sysRoot)).filter((n) => /^lp\d+$/.test(n)).sort();
  } catch {
    return [];
  }
  const out: UsbLpDevice[] = [];
  for (const name of names) {
    const deviceId = await readSysfsDeviceId(name, sysRoot);
    const parsed = deviceId ? parseDeviceId(deviceId) : null;
    out.push({ path: join(devRoot, name), name, deviceId, manufacturer: parsed?.manufacturer, model: parsed?.model });
  }
  return out;
}

export class UsbLpTransport implements PrinterTransport {
  private readonly fh: FileHandle;
  readonly path: string;
  private readonly name: string | null;
  private readonly sysRoot: string;
  private constructor(fh: FileHandle, path: string, name: string | null, sysRoot: string) {
    this.fh = fh;
    this.path = path;
    this.name = name;
    this.sysRoot = sysRoot;
  }

  /** Opens /dev/usb/lpN (or any writable path, e.g. a file for dry runs). */
  static async open(path: string, opts: { sysRoot?: string } = {}): Promise<UsbLpTransport> {
    const fh = await open(path, 'w');
    const m = /(lp\d+)$/.exec(path);
    return new UsbLpTransport(fh, path, m ? m[1]! : null, opts.sysRoot ?? SYS_USBMISC);
  }

  /** Opens the first Pantum printer found (or the first usblp printer if none says Pantum). */
  static async openFirstPantum(opts: { sysRoot?: string; devRoot?: string } = {}): Promise<UsbLpTransport> {
    const list = await listUsbLpPrinters(opts);
    const pick = list.find((d) => /pantum/i.test(d.manufacturer ?? '')) ?? list[0];
    if (!pick) throw new Error('no USB printer found under /dev/usb (is the usblp module loaded and the cable connected?)');
    return UsbLpTransport.open(pick.path, opts);
  }

  async write(bytes: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void> {
    await writeChunked(
      bytes,
      65536,
      async (part) => {
        let off = 0;
        while (off < part.length) {
          const { bytesWritten } = await this.fh.write(part, off, part.length - off);
          if (bytesWritten <= 0) throw new Error(`short write to ${this.path}`);
          off += bytesWritten;
        }
      },
      onProgress,
    );
  }

  async deviceId(): Promise<string | null> {
    return this.name ? readSysfsDeviceId(this.name, this.sysRoot) : null;
  }

  async close(): Promise<void> {
    await this.fh.close();
  }
}
