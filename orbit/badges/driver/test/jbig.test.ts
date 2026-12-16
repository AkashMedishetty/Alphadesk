import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeJbigStripes, encodeJbigStripes, makeBih } from '../src/jbig.ts';
import { jbigCases } from './jbig-cases.ts';

const ref = JSON.parse(readFileSync(new URL('./fixtures/jbig-kit.json', import.meta.url), 'utf8')) as Record<string, string>;

describe('JBIG1 (T.82) encoder is byte-identical to jbig-kit pbmtojbg', () => {
  for (const c of jbigCases()) {
    it(c.name, () => {
      const expected = new Uint8Array(Buffer.from(ref[c.name]!, 'base64'));
      const opts = { twoLine: c.twoLine, typicalPrediction: c.tp, stripeRows: c.l0 };
      const bih = makeBih(c.img.width, c.img.height, c.l0, (c.twoLine ? 0x40 : 0) | (c.tp ? 0x08 : 0));
      // BIH sanity vs. the reference header (ignoring MX which pbmtojbg -m 0 also writes as 0)
      expect(Array.from(expected.subarray(0, 20))).toEqual(Array.from(bih));
      const sde = encodeJbigStripes(c.img, opts);
      expect(Buffer.from(sde).toString('hex')).toBe(Buffer.from(expected.subarray(20)).toString('hex'));
      const back = decodeJbigStripes(expected.subarray(20), c.img.width, c.img.height, opts);
      expect(Buffer.from(back.data).equals(Buffer.from(c.img.data))).toBe(true);
    });
  }
});
