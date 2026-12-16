/**
 * Live differential test against the official Pantum filter (needs x86-64 Linux + Pantum driver).
 *
 *   npx tsx scripts/differential.ts [count=200] [seed=1]
 *       random matrix: page size (named + custom), media type, density, toner save, copies,
 *       rotation, negative, 1–3 pages, random bilevel/gray content, raster larger/smaller than
 *       the printer raster. Our encoder vs. official filter, byte for byte.
 *
 *   npx tsx scripts/differential.ts --chain file.pdf [lp-style options…]
 *       full CUPS chain: `cupsfilter` (Ghostscript) renders the PDF to a CUPS raster, the official
 *       filter encodes it, and our encoder encodes the same raster pixels; byte comparison.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mulberry32 } from '../test/cases.ts';
import { OFFICIAL_FILTER, OFFICIAL_PPD, officialAvailable, pjlIdentity, runOfficial } from '../test/official.ts';
import { encodePantumJob, type GrayBitmap, type PantumJobOptions } from '../src/pantum.ts';
import { CUSTOM_LIMITS_PT, MEDIA_TYPES, NAMED_SIZES, resolvePageSize, type MediaType, type PageSizeSpec } from '../src/media.ts';

if (!officialAvailable()) {
  console.error(`official filter not available (${OFFICIAL_FILTER}); set PANTUM_FILTER / PANTUM_PPD`);
  process.exit(2);
}

function same(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

function randomPage(r: () => number, w: number, h: number): GrayBitmap {
  const data = new Uint8Array(w * h).fill(255);
  const shapes = Math.floor(r() * 40);
  for (let s = 0; s < shapes; s++) {
    const kind = r();
    const x0 = Math.floor(r() * w);
    const y0 = Math.floor(r() * h);
    const rw = 1 + Math.floor(r() * Math.min(800, w));
    const rh = 1 + Math.floor(r() * Math.min(600, h));
    const v = kind < 0.6 ? 0 : kind < 0.7 ? 255 : Math.floor(r() * 256);
    const noisy = kind > 0.95;
    for (let y = y0; y < Math.min(h, y0 + rh); y++) {
      for (let x = x0; x < Math.min(w, x0 + (noisy ? Math.min(rw, 200) : rw)); x++) {
        data[y * w + x] = noisy ? Math.floor(r() * 256) : v;
      }
    }
  }
  return { width: w, height: h, data };
}

function randomMatrix(count: number, seed: number) {
  const r = mulberry32(seed);
  const mediaTypes = Object.keys(MEDIA_TYPES) as MediaType[];
  let pass = 0;
  const failures: string[] = [];
  for (let i = 0; i < count; i++) {
    let pageSize: PageSizeSpec;
    if (r() < 0.6) pageSize = NAMED_SIZES[Math.floor(r() * NAMED_SIZES.length)]!.name;
    else {
      pageSize = {
        widthPt: CUSTOM_LIMITS_PT.minW + Math.floor(r() * (CUSTOM_LIMITS_PT.maxW - CUSTOM_LIMITS_PT.minW + 1)),
        heightPt: CUSTOM_LIMITS_PT.minH + Math.floor(r() * (CUSTOM_LIMITS_PT.maxH - CUSTOM_LIMITS_PT.minH + 1)),
      };
    }
    const opts: PantumJobOptions = {
      mediaType: mediaTypes[Math.floor(r() * mediaTypes.length)],
      darkness: ([0, 2, 4] as const)[Math.floor(r() * 3)],
      tonerSave: r() < 0.15,
      copies: r() < 0.7 ? 1 : 1 + Math.floor(r() * 20),
      rotate180: r() < 0.2,
      negative: r() < 0.1,
    };
    const g = resolvePageSize(pageSize);
    const w = Math.max(1, g.width + Math.floor(r() * 80) - 60);
    const h = Math.max(1, g.height + Math.floor(r() * 80) - 60);
    const n = 1 + Math.floor(r() * (r() < 0.8 ? 1 : 3));
    const pages = Array.from({ length: n }, () => randomPage(r, w, h));
    const official = runOfficial(pages, pageSize, opts);
    const ours = encodePantumJob(pages, { ...opts, pageSize, origin: 'printable', ...pjlIdentity(official) });
    const at = same(ours, official);
    if (at < 0) pass++;
    else {
      if (process.env.DIFF_DUMP) {
        writeFileSync(join(process.env.DIFF_DUMP, `case${i}.official.bin`), official);
        writeFileSync(join(process.env.DIFF_DUMP, `case${i}.ours.bin`), ours);
        writeFileSync(join(process.env.DIFF_DUMP, `case${i}.json`), JSON.stringify({ pageSize, opts, w, h, n }));
        for (let k = 0; k < pages.length; k++) writeFileSync(join(process.env.DIFF_DUMP, `case${i}.p${k}.gray`), pages[k]!.data);
      }
      failures.push(`#${i} ${JSON.stringify({ pageSize, opts, w, h, n })} differs at byte ${at} (ours ${ours.length}, official ${official.length})`);
    }
  }
  console.log(`random matrix: ${pass}/${count} byte-identical (seed ${seed})`);
  for (const f of failures.slice(0, 20)) console.log('  FAIL', f);
  return failures.length === 0;
}

/** Minimal CUPS raster v3 reader (8-bit gray only). */
function readCupsRaster(buf: Uint8Array) {
  if (String.fromCharCode(...buf.subarray(0, 4)) !== '3SaR') throw new Error('expected CUPS raster v3 little-endian');
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pages: Array<{ bitmap: GrayBitmap; ptW: number; ptH: number; copies: number; mediaCode: number }> = [];
  let o = 4;
  while (o + 1796 <= buf.length) {
    const h = o;
    const w = v.getUint32(h + 372, true);
    const ht = v.getUint32(h + 376, true);
    const bpl = v.getUint32(h + 392, true);
    if (v.getUint32(h + 388, true) !== 8) throw new Error('expected 8-bit raster');
    const data = new Uint8Array(w * ht);
    for (let y = 0; y < ht; y++) data.set(buf.subarray(h + 1796 + y * bpl, h + 1796 + y * bpl + w), y * w);
    pages.push({
      bitmap: { width: w, height: ht, data },
      ptW: v.getUint32(h + 352, true),
      ptH: v.getUint32(h + 356, true),
      copies: v.getUint32(h + 340, true),
      mediaCode: v.getUint32(h + 380, true),
    });
    o = h + 1796 + bpl * ht;
  }
  return pages;
}

function chain(pdf: string, lpOpts: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'pantum-chain-'));
  try {
    const o = lpOpts.flatMap((x) => ['-o', x]);
    const ras = execFileSync('cupsfilter', ['-p', OFFICIAL_PPD, '-m', 'application/vnd.cups-raster', ...o, pdf], {
      maxBuffer: 1 << 30,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const rasPath = join(dir, 'in.ras');
    writeFileSync(rasPath, ras);
    const official = new Uint8Array(
      execFileSync(OFFICIAL_FILTER, ['1', 'orbit', 'chain', '1', lpOpts.join(' '), rasPath], {
        env: { ...process.env, PPD: OFFICIAL_PPD },
        maxBuffer: 1 << 30,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
    const pages = readCupsRaster(new Uint8Array(readFileSync(rasPath)));
    const kv = Object.fromEntries(lpOpts.map((x) => x.split('=') as [string, string]));
    const mediaType = (Object.keys(MEDIA_TYPES) as MediaType[]).find((m) => MEDIA_TYPES[m].code === pages[0]!.mediaCode) ?? 'Plain';
    const ours = encodePantumJob(
      pages.map((p) => p.bitmap),
      {
        pageSize: { widthPt: pages[0]!.ptW, heightPt: pages[0]!.ptH },
        mediaType,
        copies: pages[0]!.copies,
        darkness: kv.Density ? (Number(kv.Density) as 0 | 2 | 4) : 2,
        tonerSave: kv.TonerMode === 'True',
        rotate180: kv.ImageRotation === 'True',
        negative: kv.NegativePrint === 'True',
        origin: 'printable',
        ...pjlIdentity(official),
      },
    );
    const at = same(ours, official);
    console.log(`chain ${pdf} [${lpOpts.join(' ')}]: ${at < 0 ? 'byte-identical' : `DIFFERS at ${at}`} (${official.length} bytes, ${pages.length} page(s))`);
    return at < 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args[0] === '--chain') {
  process.exit(chain(args[1]!, args.slice(2)) ? 0 : 1);
} else {
  process.exit(randomMatrix(Number(args[0] ?? 200), Number(args[1] ?? 1)) ? 0 : 1);
}
