/**
 * Helpers for differential testing against the official Pantum CUPS filter (`pt2500Filter`,
 * from Pantum's Linux driver package, x86-64 only). Node-only. The filter binary and PPD are
 * NOT part of this repo; point PANTUM_FILTER / PANTUM_PPD at a local install.
 *
 * We feed the filter a CUPS raster (v3, 8-bit gray) built from our own bitmap, exactly like
 * cupsd would after Ghostscript, and capture what it writes for the USB printer.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MEDIA_TYPES, resolvePageSize, type MediaType } from '../src/media.ts';
import { normalizeOptions, type GrayBitmap, type PantumJobOptions } from '../src/pantum.ts';
import type { PageSizeSpec } from '../src/media.ts';

export const OFFICIAL_FILTER = process.env.PANTUM_FILTER ?? '/usr/lib/cups/filter/pt2500Filter';
export const OFFICIAL_PPD = process.env.PANTUM_PPD ?? '/usr/share/cups/model/Pantum/Pantum BP2300 Series.ppd';

export function officialAvailable(): boolean {
  return existsSync(OFFICIAL_FILTER) && existsSync(OFFICIAL_PPD) && process.platform === 'linux' && process.arch === 'x64';
}

/** PostScript MediaType strings the PPD sets for each choice. */
const PS_MEDIA: Record<MediaType, string> = {
  Plain: 'Plain', Thick: 'Thick', Envelope: 'Envelope', Transparency: 'Transparency', Cardstock: 'Card', Tissue: 'Tissue', Label: 'Labels',
};

/** Builds a CUPS raster v3 stream ("3SaR", little-endian cups_page_header2_t, 8-bit W colorspace). */
export function cupsRaster(pages: GrayBitmap[], pageSize: PageSizeSpec, opts: PantumJobOptions): Uint8Array {
  const g = resolvePageSize(pageSize);
  const mt = opts.mediaType ?? 'Plain';
  const parts: Uint8Array[] = [new TextEncoder().encode('3SaR')];
  for (const p of pages) {
    const h = new Uint8Array(1796);
    const v = new DataView(h.buffer);
    const str = (off: number, s: string) => h.set(new TextEncoder().encode(s).subarray(0, 63), off);
    const u = (off: number, x: number) => v.setUint32(off, x >>> 0, true);
    const f = (off: number, x: number) => v.setFloat32(off, x, true);
    str(128, PS_MEDIA[mt]);
    u(276, 600); u(280, 600); // HWResolution
    u(284, 14); u(288, 14); u(292, g.ptW - 14); u(296, g.ptH - 14); // ImagingBoundingBox
    u(312, 14); u(316, 14); // Margins
    u(336, opts.negative ? 1 : 0);
    u(340, opts.copies ?? 1);
    u(352, g.ptW); u(356, g.ptH);
    u(372, p.width); u(376, p.height);
    u(380, MEDIA_TYPES[mt].code);
    u(384, 8); u(388, 8); u(392, p.width);
    u(396, 0); u(400, 0); // chunky, CUPS_CSPACE_W
    u(420, 1);
    f(424, 1);
    f(428, g.ptW); f(432, g.ptH);
    f(436, 14.17); f(440, 14.17); f(444, g.ptW - 14.17); f(448, g.ptH - 14.17);
    parts.push(h, p.data.subarray(0, p.width * p.height));
  }
  let n = 0;
  for (const x of parts) n += x.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

/** The option string cupsd would pass as argv[5]. */
export function filterOptionString(opts: PantumJobOptions): string {
  const o = normalizeOptions(opts);
  const parts = [`MediaType=${opts.mediaType ?? 'Plain'}`, `Density=${o.density}`];
  if (opts.tonerSave) parts.push('TonerMode=True');
  if (opts.rotate180) parts.push('ImageRotation=True');
  if (opts.negative) parts.push('NegativePrint=True');
  return parts.join(' ');
}

/** Runs the official filter; returns its stdout (the bytes destined for the USB printer). */
export function runOfficial(pages: GrayBitmap[], pageSize: PageSizeSpec, opts: PantumJobOptions): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), 'pantum-diff-'));
  try {
    const ras = join(dir, 'in.ras');
    writeFileSync(ras, cupsRaster(pages, pageSize, opts));
    const out = execFileSync(OFFICIAL_FILTER, ['1', 'orbit', 'test', '1', filterOptionString(opts), ras], {
      env: { ...process.env, PPD: OFFICIAL_PPD },
      maxBuffer: 1 << 30,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reads JOBTIME / JOBOWNER from a captured stream so our encoder can reproduce them. */
export function pjlIdentity(stream: Uint8Array): { jobTime: Date; jobOwner: string } {
  const head = new TextDecoder('latin1').decode(stream.subarray(0, 200));
  const t = /JOBTIME=(\d\d):(\d\d):(\d\d):(\d\d):(\d{4})\r\n/.exec(head);
  const o = /JOBOWNER=([^\r]*)\r\n/.exec(head);
  if (!t || !o) throw new Error('no PJL identity in stream');
  const jobTime = new Date(Number(t[5]), Number(t[4]) - 1, Number(t[3]), Number(t[2]), Number(t[1]));
  return { jobTime, jobOwner: o[1]! };
}
