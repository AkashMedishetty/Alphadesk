import { writeFileSync, mkdirSync } from 'node:fs';
import { loadDefaultFonts } from '../src/node/fonts.ts';
import { renderBadge } from '../src/render.ts';
import { BUILTIN_TEMPLATES } from '../src/templates.ts';
import { encodePng } from '../src/png.ts';
const fonts = loadDefaultFonts();
const dir = process.argv[2] ?? '/tmp/claude-0/-home-user-Alphadesk/71292d5c-277c-5fbe-a121-5c3d8f66c05d/scratchpad/prev';
mkdirSync(dir, { recursive: true });
const a = { code: 'ORB-2026-00042', first: 'Priya', last: 'Raghunathan', company: 'Northwind Events Pvt Ltd', title: 'Head of Partnerships', category: 'Speaker' };
for (const t of BUILTIN_TEMPLATES) {
  const t0 = performance.now();
  const p = renderBadge(t, a, { fonts, dpi: 150, context: { eventName: 'Orbit Summit 2026', eventDate: '14–15 March · Bengaluru' } });
  console.log(t.id, (performance.now() - t0).toFixed(1), 'ms', p.width, p.height, p.warnings);
  writeFileSync(`${dir}/${t.id}.png`, encodePng(p));
}
