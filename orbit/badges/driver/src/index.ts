/**
 * @orbit/pantum-driver — open, isomorphic driver for the Pantum BP2300/BP2310 series (USB GDI
 * "PL" stream). Browser-safe entry point: no Node APIs. The Linux /dev/usb/lp transport lives in
 * `@orbit/pantum-driver/node`, the WebUSB transport in `@orbit/pantum-driver/webusb`.
 */

export {
  encodePantumJob,
  rasterizePage,
  normalizeOptions,
  formatJobTime,
  dotCountField,
  countBlack,
  type GrayBitmap,
  type PantumJobOptions,
} from './pantum.ts';
export { decodePantumJob, parsePantumStream, type DecodedJob, type DecodedPage, type PantumRecord } from './decode.ts';
export {
  NAMED_SIZES,
  MEDIA_TYPES,
  CUSTOM_LIMITS_PT,
  MARGIN_PT,
  MARGIN_PX,
  DPI,
  BAND_ROWS,
  geometryForPoints,
  resolvePageSize,
  mmToPt,
  type PageGeometry,
  type PageSizeSpec,
  type MediaType,
  type Density,
  type NamedSize,
} from './media.ts';
export { SCREEN_16, screenBit } from './halftone.ts';
export { encodeJbigStripes, decodeJbigStripes, createPacked, makeBih, type PackedBitmap } from './jbig.ts';
export { makeTestPage } from './testpage.ts';
export {
  PANTUM_USB_VENDOR_ID,
  USB_CLASS_PRINTER,
  parseDeviceId,
  isBp2300Series,
  type PrinterTransport,
  type DeviceIdFields,
} from './transport/types.ts';

import { encodePantumJob, type GrayBitmap, type PantumJobOptions } from './pantum.ts';
import type { PrinterTransport } from './transport/types.ts';

/** Encodes and sends a job; returns the number of bytes written. */
export async function printPantumJob(
  transport: PrinterTransport,
  pages: readonly GrayBitmap[],
  opts: PantumJobOptions = {},
  onProgress?: (sent: number, total: number) => void,
): Promise<number> {
  const bytes = encodePantumJob(pages, opts);
  await transport.write(bytes, onProgress);
  return bytes.length;
}
