// End-to-end against a REAL hub serving client/dist (e.g. hub on :8802 with ORBIT_DEMO=1).
// Bootstrap via onboarding → seeded data renders → command streams → approve → second device
// pairs with the code shown on the first → reload renders from cache.
// Usage: ORBIT_URL=http://localhost:8802 ORBIT_SETUP_SECRET=… node scripts/e2e-hub.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const BASE = process.env.ORBIT_URL || 'http://localhost:8802';
const SECRET = process.env.ORBIT_SETUP_SECRET;

(async () => {
  assert.ok(SECRET, 'set ORBIT_SETUP_SECRET');
  const browser = await chromium.launch();
  const errors = [];
  const a = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  a.on('pageerror', (e) => errors.push('A: ' + e.message));

  // 1. Onboarding → set up this hub.
  await a.goto(BASE + '/', { waitUntil: 'networkidle' });
  await a.click('text=Set up this hub');
  const inputs = a.locator('form input');
  await inputs.nth(0).fill('Test Owner');
  await inputs.nth(1).fill('E2E Desktop');
  await inputs.nth(2).fill(SECRET);
  await a.click('button[type=submit]');
  await a.waitForSelector('.now', { timeout: 8000 });
  await a.waitForFunction(() => [...document.querySelectorAll('[role=status].pill')].some((p) => /Live/.test(p.textContent ?? '')), null, { timeout: 8000 });
  const token = await a.evaluate(() => localStorage.getItem('orbit.token'));
  assert.ok(token, 'token stored');

  // 2. Seeded data arrived over the WebSocket snapshot.
  await a.waitForFunction(() => document.querySelectorAll('.wk, .ti').length > 0, null, { timeout: 8000 });

  // 3. Command → streamed answer → approval → approve.
  await a.click('#cmd');
  await a.keyboard.type('Draft a WhatsApp to the test vendor');
  await a.keyboard.press('Enter');
  await a.waitForSelector('[role=dialog] .q');
  await a.waitForFunction(() => /Approve it below/.test(document.querySelector('[role=dialog] .answer')?.textContent ?? ''), null, { timeout: 8000 });
  await a.waitForSelector('[role=dialog] .aps .btn.primary');
  await a.click('[role=dialog] .aps .btn.primary');
  await a.waitForFunction(() => /approved|executed|failed/.test(document.querySelector('[role=dialog] .aps .pill')?.textContent ?? ''), null, { timeout: 8000 });
  await a.keyboard.press('Escape');

  // 4. Second device pairs with the code shown on the first device.
  await a.evaluate(() => (location.hash = '#/devices'));
  await a.click('text=Pair new device');
  const b = await browser.newPage({ viewport: { width: 390, height: 844 } });
  b.on('pageerror', (e) => errors.push('B: ' + e.message));
  await b.goto(BASE + '/', { waitUntil: 'networkidle' });
  await b.click('text=Pair with code');
  await b.fill('form input', 'E2E Phone');
  await b.click('button[type=submit]');
  await b.waitForSelector('input.code');
  await a.waitForSelector('.codes .big', { timeout: 8000 });
  const code = (await a.textContent('.codes .big')).replace(/\D/g, '');
  assert.equal(code.length, 6, 'pairing code shown on device A');
  await b.fill('input.code', code);
  await b.click('button[type=submit]');
  await b.waitForSelector('.now', { timeout: 8000 });

  // 5. Reload B: cached snapshot renders before the socket connects.
  await b.waitForTimeout(1500); // allow persist debounce
  await b.reload({ waitUntil: 'domcontentloaded' });
  await b.waitForSelector('.now', { timeout: 3000 });

  await browser.close();
  assert.deepEqual(errors, [], 'no page errors');
  console.log('e2e against real hub OK');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
