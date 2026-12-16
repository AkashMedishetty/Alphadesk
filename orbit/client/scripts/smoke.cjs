// Interaction smoke test against `vite preview` in demo mode (no hub needed):
// command bar → optimistic card → streamed answer → approval → approve; reminders; day-of delay.
// Usage: node scripts/smoke.cjs  (expects preview on ORBIT_URL, default http://localhost:8802)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const BASE = process.env.ORBIT_URL || 'http://localhost:8802';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/?demo#/`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.now');

  // "/" focuses the command bar.
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'cmd', '"/" focuses the command bar');
  await page.waitForSelector('.pop .chip');

  // Submit → optimistic sheet within 300 ms.
  await page.keyboard.type('Vendor Soundwave is late, draft a WhatsApp');
  const t0 = Date.now();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role=dialog] .q');
  const shown = Date.now() - t0;
  assert.ok(shown < 300, `command sheet visible in ${shown} ms`);
  assert.match(await page.textContent('[role=dialog] .q'), /Soundwave/);

  // Streamed answer + approval card appear.
  await page.waitForSelector('[role=dialog] .answer', { timeout: 5000 });
  await page.waitForSelector('[role=dialog] .aps .ap', { timeout: 5000 });
  await page.waitForFunction(() => /needs approval/i.test(document.querySelector('[role=dialog] .pill')?.textContent ?? ''), null, { timeout: 8000 });
  assert.match(page.url(), /#\/commands\/c/, 'URL switched from temp id to hub id');

  // Approve from the sheet.
  const before = await page.$$eval('.rail .badge', (b) => b[0]?.textContent);
  await page.click('[role=dialog] .aps .btn.primary');
  await page.waitForFunction(() => document.querySelector('[role=dialog] .aps .pill')?.textContent?.includes('executed'), null, { timeout: 4000 });
  const after = await page.$$eval('.rail .badge', (b) => b[0]?.textContent);
  assert.notEqual(before, after, 'approval badge count changed');

  // Esc closes the sheet and returns to Now.
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role=dialog]', { state: 'detached' });
  assert.ok(page.url().endsWith('#/'), 'back to Now');

  // Reminders: manual add + complete.
  await page.click('a[href="#/reminders"]');
  await page.waitForSelector('.quick');
  await page.click('.screen-head .btn');
  await page.fill('.manual input.input', 'Smoke test reminder');
  await page.click('.manual button[type=submit]');
  await page.waitForSelector('main .rem:has-text("Smoke test reminder") >> visible=true'); // Now stays mounted (hidden) too
  const row = page.locator('.rem', { hasText: 'Smoke test reminder' });
  await row.locator('.chk').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.rem.done .title')].some((t) => t.textContent.includes('Smoke test reminder')));

  // Day-of: +10 min delay shifts the next item.
  await page.evaluate(() => (location.hash = '#/events/e1/live'));
  await page.waitForSelector('.dayof .next-card');
  const nextBefore = await page.textContent('.next-card .who');
  await page.click('.actions .act:nth-child(2)');
  await page.waitForFunction((b) => document.querySelector('.next-card .who')?.textContent !== b, nextBefore);
  assert.match(await page.textContent('.next-card .who'), /\+10 min/);

  // Theme toggle persists.
  await page.evaluate(() => (location.hash = '#/settings'));
  await page.click('.segb:nth-child(3)');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');

  await browser.close();
  assert.deepEqual(errors, [], 'no page errors');
  console.log(`smoke OK (command sheet in ${shown} ms)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
