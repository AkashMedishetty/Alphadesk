#!/usr/bin/env node
// Screenshots of the populated app against a REAL hub (demo data, mock AI), at deviceScaleFactor 2.
//
//   ORBIT_URL=http://localhost:8810 ORBIT_TOKEN_FILE=/path/to/token node scripts/screenshots.cjs [outDir]
//
// The token comes from scripts/e2e.cjs (ORBIT_TOKEN_OUT). Writes into docs/screenshots/ by default.
// Uses the preinstalled `playwright` package (chromium).
const { chromium, devices } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.ORBIT_URL || 'http://localhost:8810';
const TOKEN = process.env.ORBIT_TOKEN || (process.env.ORBIT_TOKEN_FILE && fs.readFileSync(process.env.ORBIT_TOKEN_FILE, 'utf8').trim());
const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'docs', 'screenshots'));

async function api(method, p, body) {
  const res = await fetch(BASE + '/api' + p, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    await sleep(200);
  }
  throw new Error('timed out');
}

(async () => {
  if (!TOKEN) throw new Error('set ORBIT_TOKEN or ORBIT_TOKEN_FILE');
  fs.mkdirSync(OUT, { recursive: true });

  // Make sure there is something pending and something running to look at.
  const draft = await api('POST', '/command', { text: 'draft a whatsapp to the caterer asking them to confirm 180 plates for the Sharma wedding' });
  const draftCmd = await until(async () => {
    const { json } = await api('GET', '/commands?limit=30');
    const c = json.find((x) => x.id === draft.json.id);
    return c && ['waiting_approval', 'done', 'error'].includes(c.state) ? c : undefined;
  });
  const approvalId = draftCmd.approvalIds[0];
  const sess = await api('POST', '/sessions', { title: 'Guest arrival simulation', goal: 'Simulate guest arrivals for the Sharma wedding: 400 guests, 2 gates, valet', autoApprove: true });
  const sessionId = sess.json && sess.json.id;
  const { json: events } = await api('GET', '/events');
  const live = events.find((e) => e.status === 'live') || events[0];

  const browser = await chromium.launch();
  const errors = [];
  async function shoot(name, opts, route, prep) {
    const ctx = await browser.newContext({ deviceScaleFactor: 2, colorScheme: 'dark', timezoneId: process.env.ORBIT_TZ || 'Asia/Kolkata', ...opts });
    await ctx.addInitScript((t) => {
      try {
        localStorage.setItem('orbit.token', t);
      } catch {}
    }, TOKEN);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(BASE + '/#/', { waitUntil: 'networkidle' });
    await page.waitForSelector('.now', { timeout: 10000 });
    if (route) {
      await page.evaluate((r) => (location.hash = '#' + r), route);
      await page.waitForTimeout(600);
    }
    if (prep) await prep(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    console.log('wrote', name + '.png');
    await ctx.close();
  }

  const tabL = { viewport: { width: 960, height: 600 }, hasTouch: true };
  const tabP = { viewport: { width: 600, height: 960 }, hasTouch: true };
  await shoot('now-tablet-landscape', tabL);
  await shoot('now-tablet-portrait', tabP);
  await shoot('now-tablet-landscape-light', { ...tabL, colorScheme: 'light' });
  await shoot('desktop-now', { viewport: { width: 1440, height: 900 } });
  const { defaultBrowserType: _ignored, ...iphone } = devices['iPhone 13'];
  await shoot('phone-now', { ...iphone, deviceScaleFactor: 2 });
  await shoot('command-result', tabL, null, async (page) => {
    await page.click('#cmd');
    await page.fill('#cmd', 'what is on this week?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role=dialog] .q');
    await page.waitForFunction(() => (document.querySelector('[role=dialog] .answer')?.textContent ?? '').trim().length > 40, null, { timeout: 10000 });
    // Wait for the streamed answer to finish (state pill leaves "Working").
    await page.waitForFunction(() => !/Working|Thinking/i.test(document.querySelector('[role=dialog] .state')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(300);
  });
  await shoot('approvals', { viewport: { width: 1280, height: 800 } }, approvalId ? '/approvals/' + approvalId : '/approvals');
  await shoot('approvals-light', { viewport: { width: 1280, height: 800 }, colorScheme: 'light' }, approvalId ? '/approvals/' + approvalId : '/approvals');
  await shoot('event-dayof', tabL, `/events/${live.id}/live`);
  await shoot('sessions-live', tabL, sessionId ? '/sessions/' + sessionId : '/sessions', async (page) => {
    await page.waitForFunction(() => (document.querySelector('[role=log]')?.children.length ?? 0) >= 4, null, { timeout: 15000 }).catch(() => {});
  });
  await shoot('inbox', tabL, '/inbox');
  await shoot('inbox-thread', tabL, '/inbox', async (page) => {
    await page.locator('main a[href^="#/inbox/"] >> visible=true').first().click();
    await page.waitForTimeout(500);
  });
  await shoot('events', tabL, '/events');
  await shoot('devices', tabL, '/devices');
  await shoot('reminders', tabL, '/reminders');

  await browser.close();
  if (errors.length) {
    console.error('page errors:\n' + errors.join('\n'));
    process.exit(1);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
