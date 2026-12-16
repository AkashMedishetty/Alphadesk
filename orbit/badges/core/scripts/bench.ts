/** Render + encode benchmark: npx tsx scripts/bench.ts [dpi=300] [iterations=20] */
import { loadDefaultFonts } from '../src/node/fonts.ts';
import { renderBadge } from '../src/render.ts';
import { getBuiltinTemplate, BUILTIN_TEMPLATES } from '../src/templates.ts';
import { encodePwgRaster } from '../src/pwg.ts';
import { encodeUrf } from '../src/urf.ts';
import { encodePng } from '../src/png.ts';

const dpi = Number(process.argv[2] ?? 300);
const N = Number(process.argv[3] ?? 20);
const t0 = performance.now();
const fonts = loadDefaultFonts();
console.log(`font load ${(performance.now() - t0).toFixed(1)} ms`);
const a = { code: 'ORB-2026-00042', first: 'Priya', last: 'Raghunathan', company: 'Northwind Events Pvt Ltd', title: 'Head of Partnerships', category: 'Speaker' };
const ctx = { eventName: 'Orbit Summit 2026', eventDate: '14–15 March · Bengaluru' };
for (const tpl of BUILTIN_TEMPLATES) {
  const t = getBuiltinTemplate(tpl.id)!;
  renderBadge(t, a, { fonts, dpi, context: ctx }); // warm-up
  let r = 0, p = 0, u = 0, png = 0, bytes = 0;
  for (let i = 0; i < N; i++) {
    const s0 = performance.now();
    const page = renderBadge(t, { ...a, first: `Priya${i % 3 ? '' : 'nka'}`, code: `ORB-${i}` }, { fonts, dpi, context: ctx });
    const s1 = performance.now();
    bytes = encodePwgRaster([page], { dpi }).length;
    const s2 = performance.now();
    encodeUrf([page], { dpi });
    const s3 = performance.now();
    if (i < 3) encodePng(page);
    const s4 = performance.now();
    r += s1 - s0; p += s2 - s1; u += s3 - s2; if (i < 3) png += s4 - s3;
  }
  console.log(`${t.id.padEnd(12)} @${dpi}dpi  render ${(r / N).toFixed(1)} ms · PWG ${(p / N).toFixed(1)} ms (${(bytes / 1024).toFixed(0)} KiB) · URF ${(u / N).toFixed(1)} ms · PNG ${(png / 3).toFixed(1)} ms`);
}
