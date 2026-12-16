/**
 * Write PNG previews of all built-in templates for sample attendees to orbit/docs/badges/.
 *   npx tsx scripts/preview.ts [outDir] [--dpi 200]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDefaultFonts } from '../src/node/fonts.ts';
import { renderBadge, renderSheet, renderTestPage, type Attendee } from '../src/render.ts';
import { BUILTIN_TEMPLATES } from '../src/templates.ts';
import { encodePng } from '../src/png.ts';
import { createBitmap } from '../src/bitmap.ts';
import { Path, fillPath } from '../src/raster.ts';
import { drawLine } from '../src/text.ts';
import { pickFace } from '../src/font.ts';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dpiIdx = args.indexOf('--dpi');
const dpi = dpiIdx >= 0 ? Number(args[dpiIdx + 1]) : 200;
const outDir = resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--dpi') ?? join(here, '..', '..', '..', 'docs', 'badges'));
mkdirSync(outDir, { recursive: true });

const fonts = loadDefaultFonts();
const context = {
  eventName: 'Orbit Summit 2026',
  eventDate: '14–15 March · Bengaluru',
  backText:
    'WI-FI  OrbitGuest · password summit2026\n\nDAY 1 — 14 MARCH\n09:30  Keynote · Hall A\n11:00  Breakouts · Rooms 1–4\n13:00  Lunch · Terrace\n17:30  Networking drinks\n\nDAY 2 — 15 MARCH\n10:00  Panels · Hall A\n16:00  Closing · Hall A\n\nHelp desk: +91 80 4000 2026',
};
const people: Attendee[] = [
  { code: 'ORB-2026-00042', first: 'Priya', last: 'Raghunathan', company: 'Northwind Events Pvt Ltd', title: 'Head of Partnerships', category: 'Speaker' },
  { code: 'ORB-2026-00043', first: 'Maximiliana Alexandra', last: 'Vandenberghe', company: 'International Federation of Exhibition Organisers', title: 'Senior Vice President, Global Strategic Partnerships', category: 'VIP' },
  { code: 'ORB-2026-00044', first: 'Jo', last: 'Kim', company: 'Globex', title: 'Producer', category: 'Staff' },
  { code: 'ORB-2026-00045', first: 'Kwame', last: 'Mensah', company: 'Acme Corp', title: 'CTO', category: 'Delegate' },
];

// A simple sample logo: a ring + wordmark, to show logo placement.
function sampleLogo() {
  const b = createBitmap(400, 120);
  fillPath(b, new Path(0.1).ellipse(60, 60, 52, 52).ellipse(60, 60, 34, 34), { fillRule: 'evenodd' });
  fillPath(b, new Path(0.1).ellipse(98, 24, 14, 14));
  drawLine(b, 'orbit', pickFace(fonts, 800), [], 128, 86, 92, { letterSpacingEm: -0.03 });
  return b;
}
const logo = sampleLogo();

const written: string[] = [];
const save = (name: string, png: Uint8Array) => {
  const f = join(outDir, name);
  writeFileSync(f, png);
  written.push(f);
};
for (const t of BUILTIN_TEMPLATES) {
  const t0 = performance.now();
  const page = renderBadge(t, people[0]!, { fonts, dpi, context, logo });
  const ms = performance.now() - t0;
  save(`${t.id}.png`, encodePng(page, { dpi }));
  console.log(`${t.id.padEnd(12)} ${page.width}x${page.height} @${dpi}dpi  ${ms.toFixed(1)} ms${page.warnings.length ? `  warnings: ${page.warnings.join('; ')}` : ''}`);
}
for (const id of ['a4-4up', 'insert-4x3']) {
  const t = BUILTIN_TEMPLATES.find((x) => x.id === id)!;
  const [sheet] = renderSheet(t, people, { fonts, dpi, context, logo });
  save(`${id}-sheet.png`, encodePng(sheet!, { dpi }));
}
const a6 = BUILTIN_TEMPLATES[0]!;
save('a6-portrait-long-name.png', encodePng(renderBadge(a6, people[1]!, { fonts, dpi, context }), { dpi }));
save('a6-portrait-no-logo.png', encodePng(renderBadge(a6, people[3]!, { fonts, dpi, context }), { dpi }));
save('test-page-a4.png', encodePng(renderTestPage({ width: 210, height: 297, media: 'iso_a4_210x297mm' }, { fonts, dpi: 150, printerName: 'Pantum BP2310' }), { dpi: 150 }));
console.log(`\nwrote ${written.length} previews to ${outDir}`);
