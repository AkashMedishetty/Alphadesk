#!/usr/bin/env node
// Performance on the target: emulates the 2017 Snapdragon 625 tablet with a 6x CPU throttle.
//
//   ORBIT_URL=http://localhost:8810 ORBIT_TOKEN=<device token> node scripts/perf.cjs
//
// Measures (per viewport): (a) command submit → optimistic card visible, (b) POST /api/command ack,
// (c) route switches Now→Events→Inbox, (e) first render from the cached snapshot on reload.
// (d) initial JS gzip is computed from client/dist. Prints JSON; budgets from SPEC.md.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BASE = process.env.ORBIT_URL || 'http://localhost:8810';
const TOKEN = process.env.ORBIT_TOKEN || (process.env.ORBIT_TOKEN_FILE && fs.readFileSync(process.env.ORBIT_TOKEN_FILE, 'utf8').trim());
const RATE = Number(process.env.CPU_RATE || 6);
const DIST = path.resolve(__dirname, '..', 'client', 'dist');

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.floor(s.length / 2)] * 10) / 10 : NaN;
};
const max = (xs) => Math.round(Math.max(...xs) * 10) / 10;

function initialJsGzip() {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const files = new Set();
  for (const m of html.matchAll(/(?:src|href)="\/?(assets\/[^"]+\.js)"/g)) files.add(m[1]);
  let total = 0;
  const parts = [];
  for (const f of files) {
    const gz = zlib.gzipSync(fs.readFileSync(path.join(DIST, f)), { level: 9 }).length;
    total += gz;
    parts.push({ file: f, gzipBytes: gz });
  }
  return { totalKB: Math.round((total / 1024) * 10) / 10, parts };
}

// Installed before any page script: records when the Now screen first has content, and when the WS opened.
const INIT = () => {
  window.__perf = { nowAt: null, wsOpenAt: null };
  const NativeWS = window.WebSocket;
  window.WebSocket = class extends NativeWS {
    constructor(...a) {
      super(...a);
      this.addEventListener('open', () => {
        if (window.__perf.wsOpenAt == null) window.__perf.wsOpenAt = performance.now();
      });
    }
  };
  new MutationObserver((_, obs) => {
    const now = document.querySelector('.now');
    if (now && now.textContent.trim().length > 50 && window.__perf.nowAt == null) {
      requestAnimationFrame(() => {
        window.__perf.nowAt = performance.now();
      });
      obs.disconnect();
    }
  }).observe(document, { childList: true, subtree: true });
};

async function measure(browser, viewport) {
  const log = (m) => process.stderr.write(`[${viewport.width}x${viewport.height}] ${m}\n`);
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
  await ctx.addInitScript(INIT);
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem('orbit.token', t);
    } catch {}
  }, TOKEN);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.now');
  await page.waitForTimeout(9000); // snapshot persisted + idle preloads/pre-mounts done (as on a tablet left on)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });

  log('loaded');
  // (e) reload: first render from cached snapshot (before/independent of the WS).
  const reloads = [];
  for (let i = 0; i < 3; i++) {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__perf.nowAt != null, null, { timeout: 15000 });
    const r = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const fcp = performance.getEntriesByName('first-contentful-paint')[0];
      return { nowAt: window.__perf.nowAt, wsOpenAt: window.__perf.wsOpenAt, fcp: fcp ? fcp.startTime : null, dcl: nav.domContentLoadedEventEnd };
    });
    reloads.push(r);
    await page.waitForTimeout(800);
  }

  log('reloads ' + JSON.stringify(reloads));
  // Cold switch straight after a reload (before the idle pre-mount has run), then let the app settle.
  const coldSwitch = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const t0 = performance.now();
        location.hash = '#/events';
        const check = () =>
          [...document.querySelectorAll('main h1')].some((e) => e.checkVisibility() && /Events/.test(e.textContent))
            ? requestAnimationFrame(() => resolve(performance.now() - t0))
            : requestAnimationFrame(check);
        requestAnimationFrame(check);
      }),
  );
  await page.evaluate(() => (location.hash = '#/'));
  await page.waitForTimeout(8000);
  // (c) route switches Now → Events → Inbox (hash change → heading rendered → next frame).
  const routes = [];
  for (let i = 0; i < 3; i++) {
    for (const [hash, re] of [
      ['#/events', /Events/],
      ['#/inbox', /Inbox/],
      ['#/', null],
    ]) {
      const ms = await page.evaluate(
        ([h, src]) =>
          new Promise((resolve) => {
            const re = src ? new RegExp(src) : null;
            const t0 = performance.now();
            const done = () => requestAnimationFrame(() => resolve(performance.now() - t0));
            // Visible only: list screens stay mounted (hidden) once visited.
            const vis = (e) => !!e && e.checkVisibility();
            const ok = () => (re ? [...document.querySelectorAll('main h1, .screen h1')].some((e) => vis(e) && re.test(e.textContent)) : vis(document.querySelector('.now')));
            location.hash = h;
            const check = () => (ok() ? done() : requestAnimationFrame(check));
            requestAnimationFrame(check);
          }),
        [hash, re ? re.source : null],
      );
      if (hash !== '#/') routes.push({ to: hash, ms });
    }
  }

  log('routes ' + JSON.stringify(routes));
  // (a) command submit → optimistic card, (b) POST ack measured via Resource Timing in the page.
  const submits = [];
  const acks = [];
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => (location.hash = '#/'));
    await page.waitForSelector('.now');
    await page.click('#cmd');
    await page.fill('#cmd', `what's on today ${i}`);
    // Install the listeners first (awaited) so Enter can never race ahead of them under throttling.
    await page.evaluate(() => {
      window.__submit = new Promise((resolve) => {
        let t0 = 0;
        const input = document.querySelector('#cmd');
        input.addEventListener('keydown', (e) => e.key === 'Enter' && (t0 = performance.now()), { capture: true, once: true });
        const obs = new MutationObserver(() => {
          const q = document.querySelector('[role=dialog] .q');
          if (q && t0 && /what's on today/.test(q.textContent)) {
            obs.disconnect();
            requestAnimationFrame(() => resolve(performance.now() - t0));
          }
        });
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      });
    });
    const pending = page.evaluate(() => window.__submit);
    await page.keyboard.press('Enter');
    submits.push(await Promise.race([pending, new Promise((_, rej) => setTimeout(() => rej(new Error('optimistic card not seen')), 15000))]));
    log('submit ' + i + ' ' + Math.round(submits[submits.length - 1]));
    await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('/api/command') && r.responseEnd > 0));
    const ack = await page.evaluate(() => {
      const e = performance.getEntriesByType('resource').filter((r) => r.name.endsWith('/api/command')).pop();
      performance.clearResourceTimings();
      return e.responseEnd - e.startTime;
    });
    acks.push(ack);
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
  }

  await ctx.close();
  return {
    viewport: `${viewport.width}x${viewport.height}@2x`,
    cpuThrottle: RATE,
    a_submitToCardMs: { median: median(submits), max: max(submits), samples: submits.map(Math.round) },
    b_commandAckInPageMs: { median: median(acks), max: max(acks) },
    c_routeSwitchMs: {
      events: median(routes.filter((r) => r.to === '#/events').map((r) => r.ms)),
      inbox: median(routes.filter((r) => r.to === '#/inbox').map((r) => r.ms)),
      max: max(routes.map((r) => r.ms)),
      coldAfterReloadMs: Math.round(coldSwitch),
    },
    e_cachedReload: {
      nowRenderedMs: median(reloads.map((r) => r.nowAt)),
      fcpMs: median(reloads.map((r) => r.fcp)),
      wsOpenMs: median(reloads.map((r) => r.wsOpenAt ?? NaN)),
      renderedBeforeWs: reloads.every((r) => r.wsOpenAt == null || r.nowAt <= r.wsOpenAt + 1),
    },
  };
}

async function serverAck() {
  const xs = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    const res = await fetch(BASE + '/api/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN },
      body: JSON.stringify({ text: `perf ping ${i}` }),
    });
    await res.json();
    xs.push(performance.now() - t0);
  }
  return { median: median(xs), max: max(xs) };
}

(async () => {
  if (!TOKEN) throw new Error('set ORBIT_TOKEN or ORBIT_TOKEN_FILE');
  const browser = await chromium.launch();
  const out = {
    budgets: { a_submitToCardMs: 300, b_commandAckMs: 100, c_routeSwitchMs: 50, d_initialJsGzipKB: 60, e_cachedFirstRenderMs: 1000 },
    d_initialJsGzip: initialJsGzip(),
    b_commandAckServerMs: await serverAck(),
    runs: [],
  };
  out.runs.push(await measure(browser, { width: 960, height: 600 }));
  out.runs.push(await measure(browser, { width: 600, height: 960 }));
  await browser.close();
  console.log(JSON.stringify(out, null, 2));
  if (process.env.ORBIT_PERF_JSON) fs.writeFileSync(process.env.ORBIT_PERF_JSON, JSON.stringify(out, null, 2));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
