import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { CASES, rasterSize } from './cases.ts';
import { pjlIdentity } from './official.ts';
import { encodePantumJob } from '../src/pantum.ts';
import { decodePantumJob } from '../src/decode.ts';

const dir = new URL('./fixtures/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8')) as Record<string, { bytes: number; sha256: string }>;

function firstDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

describe('byte-identical to the official BP2300-series filter (captured fixtures)', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const official = new Uint8Array(gunzipSync(readFileSync(new URL(`${c.name}.bin.gz`, dir))));
      expect(createHash('sha256').update(official).digest('hex')).toBe(manifest[c.name]!.sha256);
      const { w, h } = rasterSize(c);
      const pages = c.pages.map((gen) => gen(w, h));
      const ours = encodePantumJob(pages, { ...c.opts, pageSize: c.pageSize, origin: 'printable', ...pjlIdentity(official) });
      const at = firstDiff(ours, official);
      if (at >= 0) {
        // helpful failure: compare decoded structure
        const a = decodePantumJob(ours, { bitmaps: false });
        const b = decodePantumJob(official, { bitmaps: false });
        expect({ at, pages: a.pages, density: a.density }).toEqual({ at: -1, pages: b.pages, density: b.density });
      }
      expect(at).toBe(-1);
    });
  }
});
