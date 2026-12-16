// Visual review: renders the built client in demo mode at the reference sizes.
// Usage: (npm run build && npx vite preview --port 8802 &) ; node scripts/screenshots.cjs [outDir] [extraDir]
// Uses the preinstalled Playwright (do not add it as a dependency).
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');

const BASE = process.env.ORBIT_URL || 'http://localhost:8802';
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '../../docs/screenshots'));
const EXTRA = process.argv[3] ? path.resolve(process.argv[3]) : null;
const SIZES = [
  [390, 844],
  [600, 960],
  [960, 600],
  [1280, 800],
  [1440, 900],
];
const EXTRA_ROUTES = [
  ['approvals', '/approvals/a1'],
  ['inbox', '/inbox'],
  ['thread', '/inbox/%2B919820011223'],
  ['events', '/events'],
  ['event', '/events/e1'],
  ['dayof', '/events/e1/live'],
  ['sessions', '/sessions'],
  ['session', '/sessions/s1'],
  ['reminders', '/reminders'],
  ['devices', '/devices'],
  ['settings', '/settings'],
  ['more', '/more'],
  ['command', '/commands/c1'],
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  if (EXTRA) fs.mkdirSync(EXTRA, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  for (const [w, h] of SIZES) {
    for (const scheme of ['dark', 'light']) {
      if (scheme === 'light' && !EXTRA) continue;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: scheme, hasTouch: w < 900 });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`${w}x${h} ${scheme}: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && errors.push(`${w}x${h} console: ${m.text()}`));
      await page.goto(`${BASE}/?demo#/`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.now', { timeout: 10000 });
      await page.waitForTimeout(400);
      const suffix = scheme === 'dark' ? '' : '-light';
      const file = scheme === 'dark' ? path.join(OUT, `client-${w}x${h}.png`) : path.join(EXTRA, `now-${w}x${h}${suffix}.png`);
      await page.screenshot({ path: file });
      if (EXTRA) {
        for (const [name, route] of EXTRA_ROUTES) {
          if (scheme === 'light' && !['approvals', 'event', 'dayof', 'command'].includes(name)) continue;
          await page.evaluate((r) => (location.hash = '#' + r), route);
          await page.waitForTimeout(450);
          await page.screenshot({ path: path.join(EXTRA, `${name}-${w}x${h}${suffix}.png`) });
        }
      }
      await ctx.close();
    }
  }
  // Onboarding (no token) at phone + desktop.
  if (EXTRA) {
    for (const [w, h] of [SIZES[0], SIZES[4]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      await page.goto(`${BASE}/#/`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(EXTRA, `onboarding-${w}x${h}.png`) });
      await ctx.close();
    }
  }
  await browser.close();
  if (errors.length) {
    console.error('Page errors:\n' + errors.join('\n'));
    process.exitCode = 1;
  }
  console.log('screenshots written to', OUT, EXTRA ?? '');
})();
