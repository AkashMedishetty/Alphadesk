/**
 * QR code encoding (qrcode-generator, pure JS) → module matrix, and pixel-snapped drawing so every
 * module is a whole number of printer dots (crisp, scannable output on a 300/600 dpi laser).
 */
import qrcode from 'qrcode-generator';
import { type GrayBitmap, type PixelRect, fillRect } from './bitmap.ts';

export type QrEcc = 'L' | 'M' | 'Q' | 'H';

export interface QrMatrix {
  /** Modules per side (21 for version 1 … 177 for version 40). */
  size: number;
  /** Row-major, 1 = dark. */
  modules: Uint8Array;
  version: number;
  ecc: QrEcc;
  mode: 'Numeric' | 'Alphanumeric' | 'Byte';
}

const ALNUM = /^[0-9A-Z $%*+\-./:]*$/;

function utf8BinaryString(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

/** Encode `text` into a QR module matrix, choosing the most compact mode and the smallest version. */
export function encodeQr(text: string, ecc: QrEcc = 'M'): QrMatrix {
  if (!text) throw new Error('encodeQr: empty payload');
  let mode: QrMatrix['mode'];
  let data: string;
  if (/^[0-9]+$/.test(text)) {
    mode = 'Numeric';
    data = text;
  } else if (ALNUM.test(text)) {
    mode = 'Alphanumeric';
    data = text;
  } else {
    mode = 'Byte';
    data = utf8BinaryString(text);
  }
  const qr = qrcode(0, ecc);
  qr.addData(data, mode);
  qr.make();
  const size = qr.getModuleCount();
  const modules = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) modules[r * size + c] = qr.isDark(r, c) ? 1 : 0;
  return { size, modules, version: (size - 17) / 4, ecc, mode };
}

export interface DrawQrOptions {
  /** Quiet zone in modules (spec says 4; 2 is reliable for phone scanners on white card). Default 2. */
  quietZone?: number;
  clip?: PixelRect;
  /** Horizontal placement inside the box when the snapped QR is smaller. Default 'center'. */
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
}

export interface DrawnQr {
  modulePx: number;
  /** Pixel rect of the code including the quiet zone. */
  x: number;
  y: number;
  size: number;
}

/**
 * Draw the QR inside the square-ish box (px). Module size is snapped to an integer number of pixels;
 * returns null if the box is too small for 1 px modules.
 */
export function drawQr(b: GrayBitmap, m: QrMatrix, x: number, y: number, w: number, h: number, o: DrawQrOptions = {}): DrawnQr | null {
  const quiet = o.quietZone ?? 2;
  const total = m.size + quiet * 2;
  const side = Math.min(w, h);
  const modulePx = Math.floor(side / total);
  if (modulePx < 1) return null;
  const px = modulePx * total;
  const ax = o.align ?? 'center';
  const ay = o.valign ?? 'middle';
  const ox = Math.round(ax === 'left' ? x : ax === 'right' ? x + w - px : x + (w - px) / 2);
  const oy = Math.round(ay === 'top' ? y : ay === 'bottom' ? y + h - px : y + (h - px) / 2);
  // quiet zone (white)
  fillRect(b, ox, oy, px, px, 255, o.clip);
  const start = quiet * modulePx;
  for (let r = 0; r < m.size; r++) {
    const row = r * m.size;
    let c = 0;
    while (c < m.size) {
      if (!m.modules[row + c]) {
        c++;
        continue;
      }
      // horizontal run of dark modules → one rect
      let e = c + 1;
      while (e < m.size && m.modules[row + e]) e++;
      fillRect(b, ox + start + c * modulePx, oy + start + r * modulePx, (e - c) * modulePx, modulePx, 0, o.clip);
      c = e;
    }
  }
  return { modulePx, x: ox, y: oy, size: px };
}
