/**
 * Build a Pantum BP2310 print job from a rendered badge page (usb-direct path). Runs in the render
 * worker; pure (core bitmap ops + the open driver's encoder), so it is unit-tested in Node.
 */
import { encodePantumJob, type MediaType } from '@orbit/pantum-driver';
import { copyInto, createBitmap, rotate90, type GrayBitmap } from '../../../core/src/bitmap.ts';
import { PANTUM_DPI, pantumPlan } from './pantum-map.ts';
import type { MediaProfile } from './types.ts';

/** Centre `page` (rendered at `dpi`) on a white sheet of `sheetMm`, turning it to match the sheet's orientation. */
export function placeOnSheet(page: GrayBitmap, sheetMm: { width: number; height: number }, dpi = PANTUM_DPI): GrayBitmap {
  const sw = Math.round((sheetMm.width / 25.4) * dpi);
  const sh = Math.round((sheetMm.height / 25.4) * dpi);
  let out = page;
  if (out.width > out.height !== sw > sh && Math.abs(out.width - out.height) > 2) out = rotate90(out);
  if (Math.abs(out.width - sw) <= 2 && Math.abs(out.height - sh) <= 2) return out;
  const sheet = createBitmap(sw, sh, 255);
  copyInto(sheet, out, Math.round((sw - out.width) / 2), Math.round((sh - out.height) / 2));
  return sheet;
}

export interface PantumJob {
  job: Uint8Array;
  sheet: { width: number; height: number };
  warnings: string[];
}

/** Map the profile, place the page on the sheet and encode. Throws on a profile the printer can't do. */
export function buildPantumJob(page: GrayBitmap, pageMm: { width: number; height: number }, profile: MediaProfile | null, jobOwner = 'orbit-kiosk'): PantumJob {
  const p = pantumPlan(profile, pageMm);
  if (p.errors.length) throw new Error(p.errors.join(' '));
  const sheet = placeOnSheet(page, p.sheetMm, PANTUM_DPI);
  const job = encodePantumJob([sheet], {
    pageSize: p.pageSize,
    mediaType: p.mediaType as MediaType,
    darkness: p.darkness,
    tonerSave: p.tonerSave,
    copies: p.copies,
    collate: p.collate,
    jobOwner,
  });
  return { job, sheet: { width: sheet.width, height: sheet.height }, warnings: p.warnings };
}
