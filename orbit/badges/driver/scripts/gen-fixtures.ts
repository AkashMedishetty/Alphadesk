/**
 * Regenerates test/fixtures from the OFFICIAL Pantum filter (x86-64 Linux with Pantum's driver
 * installed). Each fixture is the filter's output for one of OUR deterministic test bitmaps
 * (test/cases.ts) — no Pantum file is stored. Usage:
 *   PANTUM_FILTER=/usr/lib/cups/filter/pt2500Filter PANTUM_PPD=".../Pantum BP2300 Series.ppd" npm run fixtures
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { CASES, rasterSize } from '../test/cases.ts';
import { officialAvailable, runOfficial, OFFICIAL_FILTER } from '../test/official.ts';

if (!officialAvailable()) {
  console.error(`official filter not found at ${OFFICIAL_FILTER} (set PANTUM_FILTER / PANTUM_PPD)`);
  process.exit(1);
}
const dir = new URL('../test/fixtures/', import.meta.url);
mkdirSync(dir, { recursive: true });
const manifest: Record<string, { bytes: number; sha256: string }> = {};
let total = 0;
for (const c of CASES) {
  const { w, h } = rasterSize(c);
  const pages = c.pages.map((gen) => gen(w, h));
  const out = runOfficial(pages, c.pageSize, c.opts);
  const gz = gzipSync(out, { level: 9 });
  writeFileSync(new URL(`${c.name}.bin.gz`, dir), gz);
  manifest[c.name] = { bytes: out.length, sha256: createHash('sha256').update(out).digest('hex') };
  total += gz.length;
  console.log(c.name.padEnd(32), String(out.length).padStart(9), 'bytes');
}
writeFileSync(new URL('manifest.json', dir), JSON.stringify(manifest, null, 1) + '\n');
console.log(`${CASES.length} fixtures, ${total} bytes gzipped`);
