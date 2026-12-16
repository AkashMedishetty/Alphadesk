// Interaction timings under CDP CPU throttling (default 6x, roughly the Tab 4 8 Plus' Snapdragon 625
// against a desktop core). Serves dist/ on 127.0.0.1:7312 and drives the demo mode.
// Usage: node scripts/perf.cjs [--rate 6] [--n 5000] [--runs 7]
//
// Measured from the input event's own timestamp to the first frame after the DOM changed
// (rAF + task), i.e. what the attendee perceives, not just our handler time:
//   - boot: navigation start -> attract screen painted
//   - search: keydown -> result list painted (several keystrokes, incl. typo/fuzzy ones)
//   - print: click on "Print my badge" -> printing screen painted
//   - preview: tap a result -> confirm screen painted, and -> badge preview rendered (worker)
//   - walk-up: keystroke -> live preview re-rendered
// Note: CDP throttling slows the page's main thread; Chromium may not slow the render worker by the
// same factor, so compare with `--rate 1` to see how much of the preview time is worker compute.
const path = require('node:path');
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('/opt/node-tools/node_modules/playwright');
}
const { serve } = require('./serve.cjs');

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const RATE = arg('rate', 6);
const N = arg('n', 5000);
const RUNS = arg('runs', 7);
const PORT = 7312;
const ROOT = path.resolve(__dirname, '..');

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
};
const fmt = (a) => `median ${median(a).toFixed(0)} ms · max ${Math.max(...a).toFixed(0)} ms · n=${a.length}`;

// Installed in the page: t0 = the next `event`'s own timestamp (includes input delay); t1 = the
// first frame after the DOM reflects it. With `selector`, t1 waits until that element exists (screen
// changes); without, t1 is the frame after the input event's handlers and Svelte's flush ran
// (search results re-render synchronously in that flush, so that frame shows them).
const ARM = ({ selector, event }) => {
  window.__perfT = null;
  const frame = (resolve) => requestAnimationFrame(() => setTimeout(() => resolve(performance.now()), 0));
  window.__perfDone = new Promise((resolve) => {
    setTimeout(() => resolve(NaN), 10000);
    document.addEventListener(event, (e) => (window.__perfT ??= e.timeStamp), { capture: true, once: true });
    if (!selector) {
      // bubble phase on window = after the input's own listeners
      window.addEventListener('input', () => queueMicrotask(() => frame(resolve)), { once: true });
      return;
    }
    const mo = new MutationObserver(() => {
      if (window.__perfT !== null && document.querySelector(selector)) {
        mo.disconnect();
        frame(resolve);
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  });
};
const READ = async () => (await window.__perfDone) - window.__perfT;

async function main() {
  const server = await serve(path.join(ROOT, 'dist'), PORT);
  const browser = await playwright.chromium.launch();
  const out = { rate: RATE, attendees: N, boot: [], search: [], searchCompute: [], searchFuzzy: [], print: [], confirmPaint: [], previewRender: [], previewWorkerMs: [], previewWarmMs: [], walkupPreview: [] };
  try {
    for (let run = 0; run < RUNS; run++) {
      const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });

      await page.goto(`http://127.0.0.1:${PORT}/?mock=1&mockN=${N}`);
      await page.waitForSelector('main.attract');
      out.boot.push(await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now()), 0)))));
      await page.waitForFunction(() => window.__kiosk?.attendeeCount > 0, null, { timeout: 30000 }).catch(() => undefined);

      // search: type a surname letter by letter, each keystroke timed
      await page.click('text=Tap to check in');
      await page.waitForSelector('[data-testid="search-input"]');
      await page.waitForTimeout(300);
      for (const ch of 'krish') {
        await page.evaluate(ARM, { event: 'keydown' });
        await page.keyboard.type(ch);
        out.search.push(await page.evaluate(READ));
        out.searchCompute.push(await page.evaluate(() => window.__kiosk.perf.searchMs));
      }
      // typo pass: "krishnamrthy" (missing u) must fall back to fuzzy matching
      await page.fill('[data-testid="search-input"]', '');
      await page.fill('[data-testid="search-input"]', 'krishnamrth');
      await page.waitForTimeout(150);
      await page.evaluate(ARM, { event: 'keydown' });
      await page.keyboard.type('y');
      out.searchFuzzy.push(await page.evaluate(READ));

      // pick an attendee who has not printed yet (kiosk role can't reprint)
      await page.fill('[data-testid="search-input"]', '');
      const target = await page.evaluate(() => {
        const a = window.__kiosk.allAttendees().find((x) => !x.printedCount && x.last.length > 3) ?? null;
        return a ? `${a.first} ${a.last}` : null;
      });
      await page.fill('[data-testid="search-input"]', target ?? 'ananya krishnamurthy');
      await page.waitForSelector('[data-testid="results"] .result');
      await page.evaluate(ARM, { selector: '.confirm, [data-testid="print"]', event: 'click' });
      await page.locator('[data-testid="results"] .result').first().click();
      out.confirmPaint.push(await page.evaluate(READ));
      // preview render: same click → canvas painted
      const t = await page.evaluate(() => new Promise((resolve) => {
        const t0 = performance.now();
        const tick = () => (document.querySelector('.paper.ready') ? resolve(performance.now() - t0) : requestAnimationFrame(tick));
        tick();
      }));
      out.previewRender.push(out.confirmPaint.at(-1) + t);
      out.previewWorkerMs.push(await page.evaluate(() => window.__kiosk.perf.previewMs ?? NaN));

      // warm preview: back to the list, open the next attendee (worker/fonts already initialised)
      const firstId = await page.evaluate(() => window.__kiosk.route.id);
      await page.evaluate(() => window.__kiosk.go({ name: 'search' }));
      await page.fill('[data-testid="search-input"]', 'an');
      await page.waitForSelector('[data-testid="results"] .result');
      await page.locator('[data-testid="results"] .result').nth(1).click();
      await page.waitForSelector('.paper.ready', { timeout: 15000 });
      out.previewWarmMs.push(await page.evaluate(() => window.__kiosk.perf.previewMs ?? NaN));
      await page.evaluate((id) => window.__kiosk.go({ name: 'confirm', id }), firstId);
      await page.waitForSelector('.paper.ready', { timeout: 15000 });

      // print: click → printing screen painted
      await page.evaluate(ARM, { selector: '.printing', event: 'click' });
      await page.click('[data-testid="print"]');
      out.print.push(await page.evaluate(READ));

      // walk-up: keystroke → live preview re-rendered
      await page.evaluate(() => window.__kiosk.go({ name: 'walkup' }));
      await page.waitForSelector('[data-testid="walkup-first"]');
      await page.fill('[data-testid="walkup-first"]', 'Pri');
      await page.waitForSelector('.paper.ready', { timeout: 15000 });
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        window.__perfT = null;
        document.addEventListener('keydown', (e) => (window.__perfT ??= e.timeStamp), { capture: true, once: true });
        const c = document.querySelector('.pv canvas');
        const before = c.toDataURL().length;
        window.__perfDone = new Promise((resolve) => {
          const tick = () => {
            if (window.__perfT !== null && c.toDataURL().length !== before) resolve(performance.now());
            else setTimeout(tick, 4);
          };
          tick();
          setTimeout(() => resolve(NaN), 10000);
        });
      });
      await page.keyboard.type('y');
      out.walkupPreview.push(await page.evaluate(READ));

      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`CPU throttle ${RATE}x · ${N.toLocaleString()} attendees · ${RUNS} runs (960x600 @2x)`);
  console.log(`  boot → attract painted          ${fmt(out.boot)}`);
  console.log(`  search keystroke → results paint ${fmt(out.search)}`);
  console.log(`  search compute (index query)     ${fmt(out.searchCompute)}`);
  console.log(`  search typo keystroke → paint    ${fmt(out.searchFuzzy)}`);
  console.log(`  tap result → confirm painted     ${fmt(out.confirmPaint)}`);
  console.log(`  tap result → preview rendered    ${fmt(out.previewRender)}`);
  console.log(`  preview request → painted, cold  ${fmt(out.previewWorkerMs)}`);
  console.log(`  preview request → painted, warm  ${fmt(out.previewWarmMs)}`);
  console.log(`  tap Print → printing screen      ${fmt(out.print)}`);
  console.log(`  walk-up keystroke → preview      ${fmt(out.walkupPreview)}`);
  if (process.argv.includes('--json')) console.log(JSON.stringify(out));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
