/** @orbit/badge-station — programmatic API (the CLI lives in cli.ts). */
export { createStation, type Station, type StationOptions } from './station.ts';
export { loadConfig, type StationConfig, VERSION } from './config.ts';
export { signWebhook, verifyWebhookSignature, WEBHOOK_TYPES, type WebhookPayload, type WebhookType } from './webhooks.ts';
export { encodePdf } from './pdf.ts';
export { buildQuery, decodeDns, encodeDns, txtToMap } from './printers/dns.ts';
export { browseIppPrinters, printersFromRecords } from './printers/mdns.ts';
export { parseDeviceId, parseLpinfo, parseLpoptions, parseLpstatP, parseLpstatV, parseRequestId } from './printers/cups.ts';
export { pairWithHub, HubLink } from './hub.ts';
export type { MediaProfile, DriverOption } from './media.ts';
export type { AttendeeRecord } from './attendees.ts';
export type { JobRecord } from './queue.ts';
export {
  UsbDirectBackend,
  discoverUsbDirect,
  loadPantumDriver,
  profileToPantumOptions,
  usbDirectDriverOptions,
  validateUsbDevicePath,
  USB_DIRECT_AUTO,
} from './printers/usb-direct.ts';
export { BACKEND_KINDS, type BackendKind, type PrintBackend, PrintError, blockingProblem } from './printers/backend.ts';
