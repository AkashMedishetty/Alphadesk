/** Station print-path benchmark: render (core) + encode per backend format, A6 badge. `npx tsx scripts/bench.ts` */
import { encodePng, getBuiltinTemplate } from '@orbit/badge-core';
import { loadDefaultFonts } from '@orbit/badge-core/node';
import { encodePdf } from '../src/pdf.ts';
import { renderJob } from '../src/render.ts';
import { loadPantumDriver, profileToPantumOptions } from '../src/printers/usb-direct.ts';

const fonts = loadDefaultFonts();
const drv = await loadPantumDriver();
const t = getBuiltinTemplate('a6-portrait')!;
const att = { code: 'REG-001', first: 'Priya', last: 'Raghunathan', company: 'Northwind Traders', title: 'CTO', category: 'Speaker' };
const time = (label: string, fn: () => unknown, n = 5) => {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  const ms = (performance.now() - t0) / n;
  console.log(`${label.padEnd(44)} ${ms.toFixed(1)} ms`);
};
for (const dpi of [300, 600]) {
  const r = () => renderJob({ kind: 'badge', template: t, attendees: [att], profile: null, dpi, context: { eventName: 'Orbit Summit' } }, fonts);
  const out = r();
  time(`render A6 @${dpi}`, r);
  time(`  + PDF (cups backend) @${dpi}`, () => encodePdf(out.pages, { dpi }));
  if (dpi === 600) time('  + Pantum stream (usb-direct) @600', () => drv.encodePantumJob(out.pages, profileToPantumOptions(drv, null, out.page, 1)));
  if (dpi === 300) time('  + PNG (virtual) @300', () => encodePng(out.pages[0]!, { dpi, level: 1 }), 3);
}
