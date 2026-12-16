// Screenshot walkthrough of the kiosk in demo mode (?mock=1) at the Tab 4 8 Plus viewport, both
// orientations, DPR 2. Serves dist/ (run `npm run build` first) on 127.0.0.1:7311.
// Usage: node scripts/screenshots.cjs [outDir]
// Also reports any element that spills past the viewport or its own box (clipping/overflow check).
const path = require('node:path');
const fs = require('node:fs');
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('/opt/node-tools/node_modules/playwright');
}
const { serve } = require('./serve.cjs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '../../docs/badges'));
const PORT = 7311;
const VIEWS = [
  { name: 'landscape', width: 960, height: 600 },
  { name: 'portrait', width: 600, height: 960 },
];

// Finds visible elements that overflow the viewport horizontally, or text that is clipped by its
// own box (scrollWidth > clientWidth with overflow hidden and no ellipsis).
const OVERFLOW_PROBE = () => {
  const out = [];
  const W = innerWidth;
  const H = innerHeight;
  if (document.documentElement.scrollWidth > W + 1) out.push(`page scrolls horizontally (${document.documentElement.scrollWidth}px)`);
  const inScroller = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX) && p !== document.documentElement && p !== document.body) return true;
    }
    return false;
  };
  const describe = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''} "${(el.textContent || '').trim().slice(0, 30)}"`;
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue; // empty or visually-hidden (sr-only style) labels
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.position === 'fixed' && cs.pointerEvents === 'none' && el.closest('[aria-hidden="true"]')) continue;
    if (el.closest('[aria-hidden="true"], .sr-only')) continue;
    if ((r.right > W + 1 || r.left < -1) && !inScroller(el)) out.push(`off-screen x: ${describe(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
    if (r.bottom > H + 1 && !inScroller(el) && cs.position !== 'fixed') out.push(`off-screen y: ${describe(el)} [bottom ${Math.round(r.bottom)}]`);
    const clipsX = el.scrollWidth > el.clientWidth + 1 && /(hidden|clip)/.test(cs.overflowX) && cs.textOverflow !== 'ellipsis';
    const clipsY = el.scrollHeight > el.clientHeight + 1 && /(hidden|clip)/.test(cs.overflowY) && !cs.webkitLineClamp?.match(/\d/);
    if ((clipsX || clipsY) && el.children.length === 0 && el.textContent.trim()) out.push(`clipped text: ${describe(el)}`);
  }
  // Scroll containers are meant to scroll vertically; sideways overflow inside one means something
  // spills out of its column (tables, long tokens). Intentional horizontal scrollers opt out with
  // data-hscroll.
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (!/(auto|scroll)/.test(cs.overflowX) || el.closest('[data-hscroll]')) continue;
    if (el.scrollWidth > el.clientWidth + 1) out.push(`sideways overflow in scroller: ${describe(el)} (${el.scrollWidth} > ${el.clientWidth})`);
  }
  // Panels/cards whose content pokes out past their right edge.
  for (const el of document.querySelectorAll('.panel, .tile, .result, .kpi, .tpl')) {
    const r = el.getBoundingClientRect();
    for (const c of el.querySelectorAll('*')) {
      const cr = c.getBoundingClientRect();
      if (cr.width > 1 && cr.right > r.right + 1 && !c.closest('[data-hscroll]')) {
        out.push(`spills out of ${el.className.split(' ')[0]}: ${describe(c)} [+${Math.round(cr.right - r.right)}px]`);
        break;
      }
    }
  }
  return [...new Set(out)].slice(0, 25);
};

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist/index.html'))) throw new Error('dist/ missing - run `npm run build` first');
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve(path.join(ROOT, 'dist'), PORT);
  const browser = await playwright.chromium.launch();
  const problems = [];
  const shots = [];
  try {
    for (const v of VIEWS) {
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: 2, hasTouch: true, colorScheme: 'light', serviceWorkers: 'block' });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => problems.push(`[${v.name}] page error: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && problems.push(`[${v.name}] console: ${m.text()}`));
      const snap = async (name) => {
        await page.waitForTimeout(450); // let enter animations settle
        const file = path.join(OUT, `kiosk-${name}-${v.name}.png`);
        await page.screenshot({ path: file });
        shots.push(file);
        for (const p of await page.evaluate(OVERFLOW_PROBE)) problems.push(`[${v.name}/${name}] ${p}`);
      };

      await page.goto(`http://127.0.0.1:${PORT}/?mock=1`);
      await page.waitForSelector('main.attract');
      await page.waitForTimeout(600);
      await snap('attract');

      // Search → results
      await page.click('text=Tap to check in');
      await page.waitForSelector('[data-testid="search-input"]');
      await page.fill('[data-testid="search-input"]', 'an');
      await page.waitForSelector('[data-testid="results"] .result');
      await page.locator('[data-testid="search-input"]').blur();
      await snap('search');

      // Confirm + live preview (pick an attendee who hasn't printed yet)
      await page.fill('[data-testid="search-input"]', 'krishnamurthy');
      await page.waitForSelector('[data-testid="results"] .result');
      await page.locator('[data-testid="results"] .result').first().click();
      await page.waitForSelector('.paper.ready', { timeout: 15000 });
      await snap('confirm');

      // Print → printing → success
      await page.click('[data-testid="print"]');
      await page.waitForSelector('[data-testid="printing"], .printing', { timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(500);
      await snap('printing');
      await page.waitForFunction(() => window.__kiosk?.route.name === 'success', null, { timeout: 15000 });
      await snap('success');

      // Walk-up form, partly filled so the live preview has content
      await page.evaluate(() => window.__kiosk.go({ name: 'walkup' }));
      await page.waitForSelector('[data-testid="walkup-first"]');
      await page.fill('[data-testid="walkup-first"]', 'Priya');
      const last = page.locator('input[autocomplete="family-name"]');
      if (await last.count()) await last.fill('Raman');
      const org = page.locator('input[autocomplete="organization"]');
      if (await org.count()) await org.fill('Monsoon Studio');
      await page.locator('[data-testid="walkup-first"]').blur();
      await page.waitForSelector('.paper.ready', { timeout: 15000 }).catch(() => undefined);
      await snap('walkup');

      // Staff: unlock with the PIN pad
      await page.evaluate(() => window.__kiosk.home());
      await page.waitForSelector('main.attract');
      await page.click('button[aria-label="Staff mode"]');
      for (const d of '1234') await page.click(`.key:text-is("${d}")`);
      await page.waitForSelector('nav.rail');
      await page.waitForTimeout(400);
      await snap('staff-dashboard');

      await page.click('nav.rail button.item:has-text(\"Import CSV\")');
      await page.click('text=Use sample file');
      await page.waitForTimeout(400);
      await snap('csv-mapping');

      await page.click('nav.rail button.item:has-text(\"Badge design\")');
      await page.waitForSelector('.paper.ready', { timeout: 15000 }).catch(() => undefined);
      await snap('designer');

      await page.click('nav.rail button.item:has-text(\"Printer\")');
      await page.waitForTimeout(600);
      await snap('printer-setup');

      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`wrote ${shots.length} screenshots to ${OUT}`);
  if (problems.length) {
    console.log('layout problems:');
    for (const p of problems) console.log('  ' + p);
    process.exitCode = 1;
  } else console.log('no overflow/clipping detected');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
