/**
 * Captures reference JBIG1 encodings from jbig-kit's `pbmtojbg` (apt: jbigkit-bin) for
 * deterministic random images, so tests can check our T.82 encoder byte-for-byte without the tool.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jbigCases } from '../test/jbig-cases.ts';

const dir = mkdtempSync(join(tmpdir(), 'jbg-'));
const out: Record<string, string> = {};
try {
  for (const c of jbigCases()) {
    writeFileSync(join(dir, 'i.pbm'), Buffer.concat([Buffer.from(`P4\n${c.img.width} ${c.img.height}\n`), Buffer.from(c.img.data)]));
    const opt = (c.twoLine ? 0x40 : 0) | (c.tp ? 0x08 : 0);
    execFileSync('pbmtojbg', ['-q', '-s', String(c.l0), '-m', '0', '-p', String(opt), '-o', '3', join(dir, 'i.pbm'), join(dir, 'o.jbg')]);
    out[c.name] = readFileSync(join(dir, 'o.jbg')).toString('base64');
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync(new URL('../test/fixtures/jbig-kit.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${Object.keys(out).length} reference encodings written`);
