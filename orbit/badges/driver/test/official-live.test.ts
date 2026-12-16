/**
 * Runs only where Pantum's official x86-64 filter is installed (PANTUM_FILTER / PANTUM_PPD):
 * re-captures every differential case live and compares with our encoder byte for byte.
 */
import { describe, expect, it } from 'vitest';
import { CASES, rasterSize } from './cases.ts';
import { officialAvailable, pjlIdentity, runOfficial } from './official.ts';
import { encodePantumJob } from '../src/pantum.ts';

describe.skipIf(!officialAvailable())('live: official filter vs our encoder', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const { w, h } = rasterSize(c);
      const pages = c.pages.map((gen) => gen(w, h));
      const official = runOfficial(pages, c.pageSize, c.opts);
      const ours = encodePantumJob(pages, { ...c.opts, pageSize: c.pageSize, origin: 'printable', ...pjlIdentity(official) });
      expect(Buffer.from(ours).equals(Buffer.from(official))).toBe(true);
    });
  }
});
