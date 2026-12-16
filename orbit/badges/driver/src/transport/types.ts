/** Transport abstraction shared by the WebUSB (browser) and Linux usblp (Node) back ends. */

export interface PrinterTransport {
  /** Sends bytes to the printer's bulk-OUT pipe. Resolves when everything was accepted. */
  write(bytes: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<void>;
  /** IEEE-1284 Device ID string (e.g. "MFG:Pantum;CMD:…;MDL:BP2310 series;…"), or null if unavailable. */
  deviceId(): Promise<string | null>;
  close(): Promise<void>;
}

/** Pantum's USB vendor id (also used by the driver's own udev rules). */
export const PANTUM_USB_VENDOR_ID = 0x232b;
/** USB printer class. */
export const USB_CLASS_PRINTER = 0x07;

export interface DeviceIdFields {
  raw: string;
  manufacturer?: string;
  model?: string;
  commandSet: string[];
  fields: Record<string, string>;
}

/** Parses an IEEE-1284 Device ID ("KEY:value;KEY:value;"). Keys are matched case-insensitively. */
export function parseDeviceId(raw: string): DeviceIdFields {
  const fields: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    fields[part.slice(0, i).trim().toUpperCase()] = part.slice(i + 1).trim();
  }
  const cmd = fields['COMMAND SET'] ?? fields.CMD ?? '';
  return {
    raw,
    manufacturer: fields.MANUFACTURER ?? fields.MFG,
    model: fields.MODEL ?? fields.MDL,
    commandSet: cmd ? cmd.split(',').map((s) => s.trim()).filter(Boolean) : [],
    fields,
  };
}

/** True for models served by this encoder (BP2300/BP2310/BP2309… "BP23xx series" without W/NW is the target). */
export function isBp2300Series(id: DeviceIdFields): boolean {
  return /pantum/i.test(id.manufacturer ?? '') && /^BP23\d\d/i.test((id.model ?? '').trim());
}

/** Writes in chunks through `send`, reporting progress. */
export async function writeChunked(
  bytes: Uint8Array,
  chunk: number,
  send: (part: Uint8Array) => Promise<void>,
  onProgress?: (sent: number, total: number) => void,
): Promise<void> {
  for (let o = 0; o < bytes.length; o += chunk) {
    const part = bytes.subarray(o, Math.min(bytes.length, o + chunk));
    await send(part);
    onProgress?.(o + part.length, bytes.length);
  }
  if (bytes.length === 0) onProgress?.(0, 0);
}
