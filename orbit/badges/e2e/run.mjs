// End-to-end rehearsal of the whole Badge Station on one machine, against fakes of the real hardware:
//   - FakeIppPrinter (badge-core) mimicking a Pantum BP2310 in PWG-only mode on :7381, writing pages as PNG
//   - the station (bin/station.mjs, a real child process) on :7380 with a temp data dir, serving kiosk/dist,
//     with the fake-cups shims on PATH (cups backend) and a fake usblp device file (usb-direct backend)
//   - a webhook receiver standing in for the agency's on-site software on :7382
//   - the kiosk PWA in Chromium at 960x600 DPR 2 (Lenovo Tab 4 8 Plus) with 6x CPU throttling
// Usage: (cd badges/kiosk && npm run build) && node badges/e2e/run.mjs
// Writes docs/badges/printed-a6.png, e2e-*.png screenshots and docs/badges/e2e-results.json.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cropBitmap, encodePng, grayToRgba, inkCoverage, scaleBitmap } from '../core/src/index.ts';
import { FakeIppPrinter } from '../core/src/node/index.ts';
import { decodePantumJob } from '../driver/src/index.ts';
import { makeAttendees, toCsv } from './make-csv.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const BADGES = resolve(here, '..');
const DOCS = resolve(BADGES, '..', 'docs', 'badges');
const require = createRequire(import.meta.url);
const playwright = require('playwright');
const jsQR = createRequire(join(BADGES, 'kiosk', 'package.json'))('jsqr');

const STATION_PORT = 7380;
const PRINTER_PORT = 7381;
const HOOK_PORT = 7382;
const PIN = '482916';
const BASE = `http://127.0.0.1:${STATION_PORT}`;
const RATE = Number(process.env.E2E_CPU_RATE ?? 6);

const tmp = mkdtempSync(join(tmpdir(), 'orbit-badge-e2e-'));
const results = { startedAt: new Date().toISOString(), cpuThrottle: RATE, steps: [], timings: {}, notes: [] };
const log = (...a) => console.log('[e2e]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = async (name, fn) => {
  const t0 = performance.now();
  try {
    const note = await fn();
    results.steps.push({ step: name, pass: true, ms: Math.round(performance.now() - t0), note: note ?? '' });
    log(`PASS ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    results.steps.push({ step: name, pass: false, ms: Math.round(performance.now() - t0), note: String(e?.stack ?? e).slice(0, 600) });
    log(`FAIL ${name}: ${e?.stack ?? e}`);
  }
};
const assert = (c, msg) => {
  if (!c) throw new Error(msg);
};
const waitUntil = async (fn, what, timeoutMs = 20000, everyMs = 100) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
};

// ---- fakes ---------------------------------------------------------------------------------------
const printerOut = join(tmp, 'printer');
const printer = await FakeIppPrinter.start({ port: PRINTER_PORT, formats: 'pwg', outDir: printerOut, savePng: true, makeAndModel: 'Pantum BP2310 Series', name: 'Pantum BP2310' });
const printerUri = `ipp://127.0.0.1:${PRINTER_PORT}/ipp/print`;

const hooks = [];
const hookServer = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    hooks.push({ at: Date.now(), headers: req.headers, body });
    res.writeHead(200).end('ok');
  });
});
await new Promise((r) => hookServer.listen(HOOK_PORT, '127.0.0.1', r));

// fake CUPS (shims on PATH) + fake usblp device for the usb-direct backend
const fakeCupsDir = join(tmp, 'fake-cups');
mkdirSync(fakeCupsDir, { recursive: true });
const usbSys = join(tmp, 'sys-usbmisc');
const usbDev = join(tmp, 'dev-usb');
mkdirSync(join(usbSys, 'lp0', 'device'), { recursive: true });
mkdirSync(usbDev, { recursive: true });
writeFileSync(join(usbSys, 'lp0', 'device', 'ieee1284_id'), 'MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 series;CLS:PRINTER;DES:Pantum BP2310 series;');
writeFileSync(join(usbDev, 'lp0'), '');

// ---- station (real process) ----------------------------------------------------------------------
const dataDir = join(tmp, 'station-data');
const station = spawn(process.execPath, [join(BADGES, 'station', 'bin', 'station.mjs'), 'start'], {
  env: {
    ...process.env,
    PORT: String(STATION_PORT),
    STATION_HOST: '127.0.0.1',
    STATION_DATA_DIR: dataDir,
    STATION_PIN: PIN,
    STATION_NAME: 'E2E Hall A',
    LOG_LEVEL: 'warn',
    PATH: `${join(BADGES, 'station', 'test', 'fake-cups')}:${process.env.PATH}`,
    FAKE_CUPS_DIR: fakeCupsDir,
    STATION_USB_DEV_ROOT: usbDev,
    STATION_USB_SYS_ROOT: usbSys,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stationLog = '';
station.stdout.on('data', (d) => (stationLog += d));
station.stderr.on('data', (d) => (stationLog += d));

async function api(method, path, { token, apiKey, body, raw } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (apiKey) headers['x-api-key'] = apiKey;
  if (body !== undefined) headers['content-type'] = raw ? 'text/csv' : 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json };
}

const browser = await playwright.chromium.launch();
let staff;
let ippPrinterId;
const people = makeAttendees(200);
const byCode = (code) => people.find((p) => p.code === code);

// Decode every QR found in a page; for sheets, look in each badge slot.
function qrCodes(bmp, regions = [[0, 0, bmp.width, bmp.height]]) {
  const out = [];
  for (const [x, y, w, h] of regions) {
    let b = cropBitmap(bmp, x, y, w, h);
    if (b.width > 1400) b = scaleBitmap(b, Math.round(b.width / 2), Math.round(b.height / 2));
    const q = jsQR(grayToRgba(b), b.width, b.height);
    if (q) out.push(q.data);
  }
  return out;
}
const quadrants = (b) => {
  const w = Math.floor(b.width / 2);
  const h = Math.floor(b.height / 2);
  return [[0, 0, w, h], [w, 0, w, h], [0, h, w, h], [w, h, w, h]];
};
const jobsDone = () => printer.jobs.filter((j) => j.state === 9);

// In-page interaction timing (same technique as kiosk/scripts/perf.cjs): from the input event's own
// timestamp to the first frame after the DOM shows `selector`.
const ARM = ({ selector, event }) => {
  window.__perfT = null;
  const frame = (resolve) => requestAnimationFrame(() => setTimeout(() => resolve(performance.now()), 0));
  window.__perfDone = new Promise((resolve) => {
    setTimeout(() => resolve(NaN), 15000);
    document.addEventListener(event, (e) => (window.__perfT ??= e.timeStamp), { capture: true, once: true });
    const check = () => window.__perfT !== null && document.querySelector(selector);
    const mo = new MutationObserver(() => {
      if (check()) {
        mo.disconnect();
        frame(resolve);
      }
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
};
const READ = async () => (await window.__perfDone) - window.__perfT;

try {
  await step('station boots and serves the kiosk build', async () => {
    const h = await waitUntil(() => api('GET', '/api/health').then((r) => (r.status === 200 ? r.body : null)).catch(() => null), 'station health', 20000);
    const idx = await fetch(`${BASE}/`).then((r) => r.text());
    assert(/<div id="app"|<script type="module"/.test(idx), 'kiosk index.html not served');
    assert(!/has not been built/.test(idx), 'kiosk dist missing — run npm run build in badges/kiosk');
    return `version ${h.version ?? '?'}, kiosk index served`;
  });

  await step('staff login, add the fake BP2310 by IPP URI (PWG-only)', async () => {
    const s = await api('POST', '/api/auth/pin', { body: { pin: PIN } });
    assert(s.status === 200 && s.body.token, `pin login ${s.status} ${JSON.stringify(s.body)}`);
    staff = s.body.token;
    const add = await api('POST', '/api/printers', { token: staff, body: { backend: 'ipp', uri: printerUri, name: 'Pantum BP2310 (fake IPP)', makeDefault: true } });
    assert(add.status === 201, `add printer ${add.status} ${JSON.stringify(add.body)}`);
    ippPrinterId = add.body.id;
    assert(JSON.stringify(add.body.formats ?? []).includes('pwg'), `formats ${JSON.stringify(add.body.formats)}`);
    return `printer ${add.body.id} formats=${JSON.stringify(add.body.formats)} resolutions=${JSON.stringify(add.body.resolutions)} state=${add.body.status?.summary ?? add.body.lastState ?? '?'}`;
  });

  let apiKey;
  let webhookSecret;
  await step('settings: event, webhook receiver + secret, API key for the on-site software', async () => {
    const put = await api('PUT', '/api/settings', { token: staff, body: { eventName: 'Orbit Summit 2026', eventDate: '16 Dec 2026', venue: 'Jio World Centre, Mumbai', webhookUrl: `http://127.0.0.1:${HOOK_PORT}/orbit/webhooks`, defaultTemplate: 'a6-portrait' } });
    assert(put.status === 200, `settings ${put.status} ${JSON.stringify(put.body)}`);
    const sec = await api('POST', '/api/settings/webhook-secret', { token: staff, body: { rotate: true } });
    webhookSecret = sec.body.webhookSecret;
    assert(webhookSecret, 'no webhook secret');
    const k = await api('POST', '/api/api-keys', { token: staff, body: { name: 'On-site software (e2e)' } });
    assert(k.status === 201 && k.body.key, `api key ${k.status} ${JSON.stringify(k.body)}`);
    apiKey = k.body.key;
  });

  await step('import 200-row CSV (Indian + international, long names, one Devanagari name)', async () => {
    const csv = toCsv(people);
    writeFileSync(join(tmp, 'attendees.csv'), csv);
    const dry = await api('POST', '/api/attendees/import', { token: staff, body: { csv, dryRun: true } });
    assert(dry.status === 200, `dry run ${dry.status} ${JSON.stringify(dry.body).slice(0, 300)}`);
    const t0 = performance.now();
    const r = await api('POST', '/api/attendees/import', { token: staff, body: { csv } });
    results.timings.import200Ms = Math.round(performance.now() - t0);
    assert(r.status === 200, `import ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    const st = await api('GET', '/api/state', { token: staff });
    const total = st.body.stats?.total ?? st.body.stats?.attendees;
    assert(total === 200, `expected 200 attendees, state says ${JSON.stringify(st.body.stats)}`);
    const dev = await api('GET', '/api/attendees/by-code/ORB-1074', { token: staff });
    assert(dev.body.first === 'अनन्या', `Devanagari row: ${JSON.stringify(dev.body)}`);
    return `inserted ${r.body.inserted ?? '?'}; mapping ${JSON.stringify(dry.body.mapping ?? {}).slice(0, 160)}`;
  });

  // ---- kiosk ------------------------------------------------------------------------------------
  const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && pageErrors.push(`console: ${m.text()}`));
  // HTTP errors the kiosk saw (401 before pairing is expected; anything else is a mismatch)
  const httpErrors = [];
  page.on('response', (r) => r.status() >= 400 && httpErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });
  const shot = (name) => page.screenshot({ path: join(DOCS, `e2e-${name}.png`) });
  const typePin = async () => {
    await page.waitForSelector('.key');
    for (const d of PIN) await page.click(`.key:text-is("${d}")`);
  };

  await step('kiosk: pair with the station PIN (6 digits) and sync 200 attendees', async () => {
    const t0 = Date.now();
    await page.goto(`${BASE}/`);
    await page.waitForSelector('main.pair', { timeout: 30000 });
    results.timings.bootToPairMs = Date.now() - t0;
    await typePin();
    await page.click('button[aria-label="OK"]');
    await page.waitForSelector('main.attract', { timeout: 30000 });
    await page.waitForTimeout(1500);
    await shot('attract');
  });

  async function searchAndOpen(query, name) {
    await page.click('text=Tap to check in');
    await page.waitForSelector('[data-testid="search-input"]');
    const input = page.locator('[data-testid="search-input"]');
    // time the last three keystrokes (results narrow as you type), report the median
    await input.fill(query.slice(0, -3));
    await page.waitForTimeout(300);
    const times = [];
    for (const ch of query.slice(-3)) {
      await page.evaluate(ARM, { selector: `[data-testid="results"] .result`, event: 'keydown' });
      await input.press(ch);
      times.push(await page.evaluate(READ));
      await page.waitForTimeout(150);
    }
    const ms = times.sort((a, b) => a - b)[1];
    await page.waitForSelector(`[data-testid="results"] .result:has-text("${name}")`);
    await page.locator(`[data-testid="results"] .result:has-text("${name}")`).first().click();
    await page.waitForSelector('[data-testid="print"]');
    return ms;
  }

  async function tapPrint() {
    await page.waitForSelector('.paper.ready', { timeout: 20000 }).catch(() => undefined);
    const acceptP = page.waitForResponse((r) => r.url().endsWith('/api/print') && r.request().method() === 'POST', { timeout: 20000 });
    await page.evaluate(ARM, { selector: 'main.printing', event: 'click' });
    const t0 = Date.now();
    await page.click('[data-testid="print"]');
    const toScreen = await page.evaluate(READ);
    const resp = await acceptP;
    // in-page: click event timestamp → /api/print response fully received (Resource Timing)
    const accepted = await page.evaluate(() => {
      const e = performance.getEntriesByType('resource').filter((x) => x.name.endsWith('/api/print')).at(-1);
      return e ? Math.round(e.responseEnd - window.__perfT) : NaN;
    });
    return { toScreen, accepted, status: resp.status(), t0 };
  }

  await step('kiosk: search → check in → print A6 → fake printer receives a page whose QR = attendee code', async () => {
    const before = printer.jobs.length;
    const searchMs = await searchAndOpen('krishnam', 'Krishnamurthy');
    results.timings.searchKeystrokeToResultsMs = Math.round(searchMs);
    await shot('confirm');
    const p = await tapPrint();
    assert(p.status === 202, `print status ${p.status}`);
    results.timings.tapPrintToPrintingScreenMs = Math.round(p.toScreen);
    results.timings.tapPrintToJobAcceptedMs = p.accepted;
    await waitUntil(() => printer.jobs.length > before && printer.jobs.at(-1).state === 9, 'IPP job completed at the fake printer', 30000, 20);
    results.timings.tapPrintToPrinterReceivedMs = Date.now() - p.t0;
    await page.waitForSelector('main.success, .success', { timeout: 20000 });
    results.timings.tapPrintToSuccessScreenMs = Date.now() - p.t0;
    await shot('success');
    const job = printer.jobs.at(-1);
    assert(job.format === 'image/pwg-raster', `format ${job.format}`);
    assert(job.pages.length === 1, `pages ${job.pages.length}`);
    const pg = job.pages[0];
    const codes = qrCodes(pg);
    assert(codes.includes('ORB-1001'), `QR decoded to ${JSON.stringify(codes)}`);
    writeFileSync(join(DOCS, 'printed-a6.png'), encodePng(pg, { dpi: 300 }));
    const a = await api('GET', '/api/attendees/by-code/ORB-1001', { token: staff });
    assert(a.body.checkedInAt && a.body.printedCount === 1, `attendee state ${JSON.stringify(a.body)}`);
    return `PWG ${pg.width}x${pg.height} (A6 @300 dpi), ink ${(inkCoverage(pg) * 100).toFixed(1)}%, QR → ${codes[0]}, media=${JSON.stringify(job.jobAttributes['media-col'] ?? job.jobAttributes.media ?? '')}`.slice(0, 300);
  });

  await step('kiosk: walk-up registration → print on a4-fold', async () => {
    const s = await api('PUT', '/api/settings', { token: staff, body: { defaultTemplate: 'a4-fold' } });
    assert(s.status === 200, 'set default template');
    await page.waitForTimeout(800); // settings arrive over SSE
    const home = page.locator('button:has-text("Done"), button:has-text("Start over"), button:has-text("Finish")');
    if (await home.count()) await home.first().click();
    await page.waitForSelector('main.attract', { timeout: 20000 });
    await page.click('button.walkup');
    await page.waitForSelector('[data-testid="walkup-first"]');
    await page.fill('[data-testid="walkup-first"]', 'Priya');
    await page.fill('input[autocomplete="family-name"]', 'Raman');
    await page.fill('input[autocomplete="organization"]', 'Monsoon Studio');
    await page.fill('input[autocomplete="organization-title"]', 'Creative Director');
    await page.fill('input[type="email"]', 'priya.raman@example.com');
    const cat = page.locator('button.catbtn:has-text("DELEGATE")');
    if (await cat.count()) await cat.first().click();
    await page.waitForSelector('.paper.ready', { timeout: 20000 }).catch(() => undefined);
    await shot('walkup');
    const before = printer.jobs.length;
    const t0 = Date.now();
    await page.locator('button[type="submit"]:visible').first().click();
    await waitUntil(() => printer.jobs.length > before && printer.jobs.at(-1).state === 9, 'a4-fold job', 30000, 20);
    results.timings.walkupSubmitToPrinterMs = Date.now() - t0;
    const job = printer.jobs.at(-1);
    const pg = job.pages[0];
    assert(pg.width === 2480 && pg.height === 3508, `a4 page ${pg.width}x${pg.height}`);
    const created = (await api('GET', '/api/attendees?q=Priya%20Raman', { token: staff })).body;
    const rec = (created.items ?? created)[0];
    assert(rec?.code, 'walk-up attendee not found at the station');
    const codes = qrCodes(pg, [[0, 0, 1240, 1754]]);
    assert(codes.includes(rec.code), `front QR ${JSON.stringify(codes)} vs ${rec.code}`);
    writeFileSync(join(DOCS, 'printed-a4-fold.png'), encodePng(scaleBitmap(pg, 1240, 1754), { dpi: 150 }));
    await page.waitForSelector('main.success, .success', { timeout: 20000 });
    return `walk-up ${rec.code} registered + printed on A4 fold (${pg.width}x${pg.height}), front QR ok`;
  });

  await step('staff: batch print the 8 MEDIA attendees on a4-4up → 2 sheets × 4 badges', async () => {
    await api('PUT', '/api/settings', { token: staff, body: { defaultTemplate: 'a6-portrait' } });
    const home = page.locator('button:has-text("Done"), button:has-text("Start over"), button:has-text("Finish")');
    if (await home.count()) await home.first().click();
    await page.waitForSelector('main.attract', { timeout: 20000 });
    await page.click('button[aria-label="Staff mode"]');
    await typePin(); // the tablet now knows the PIN length: auto-submits
    await page.waitForSelector('nav.rail', { timeout: 20000 });
    await page.click('nav.rail button.item:has-text("Batch")');
    await page.click('button.pick:has-text("MEDIA")');
    await page.waitForSelector('button:has-text("Print 8")', { timeout: 10000 }).catch(async (e) => {
      await shot('batch-fail');
      throw new Error(`${e.message}\nbuttons: ${(await page.locator('main button').allInnerTexts()).join(' | ').slice(0, 600)}`);
    });
    await shot('batch');
    const before = printer.jobs.length;
    const t0 = Date.now();
    await page.click('button:has-text("Print 8")');
    await waitUntil(() => {
      const done = printer.jobs.slice(before).filter((j) => j.state === 9);
      return done.reduce((n, j) => n + j.pages.length, 0) >= 2;
    }, 'two A4 4-up sheets', 60000, 50);
    results.timings.batch8To2SheetsMs = Date.now() - t0;
    const sheets = printer.jobs.slice(before).flatMap((j) => j.pages);
    assert(sheets.length === 2, `sheets ${sheets.length}`);
    const codes = sheets.flatMap((s) => qrCodes(s, quadrants(s)));
    const media = people.filter((p) => p.category === 'MEDIA').map((p) => p.code).sort();
    assert(JSON.stringify([...codes].sort()) === JSON.stringify(media), `QRs ${JSON.stringify(codes)} vs ${JSON.stringify(media)}`);
    writeFileSync(join(DOCS, 'printed-a4-4up.png'), encodePng(scaleBitmap(sheets[0], 1240, 1754), { dpi: 150 }));
    const jobs = printer.jobs.length - before;
    await page.click('nav.rail button.item:has-text("Dashboard")').catch(() => undefined);
    return `${jobs} IPP job(s), ${sheets.length} sheets, all 8 QR codes decoded from the quadrants`;
  });

  await step('format negotiation: printer switches to URF-only → station re-probes → kiosk print goes as URF', async () => {
    printer.opts.formats = 'urf';
    const r = await api('POST', `/api/printers/${ippPrinterId}/refresh`, { token: staff });
    assert(r.status === 200, `refresh ${r.status}`);
    assert(JSON.stringify(r.body.formats).includes('urf') && !JSON.stringify(r.body.formats).includes('pwg'), `formats after refresh ${JSON.stringify(r.body.formats)}`);
    // leave staff mode, print as an attendee
    await page.locator('button:has-text("Lock"), button[aria-label*="Lock"]').first().click();
    await page.waitForSelector('main.attract', { timeout: 20000 });
    const before = printer.jobs.length;
    await searchAndOpen('bennett', 'Bennett');
    const p = await tapPrint();
    assert(p.status === 202, `print ${p.status}`);
    await waitUntil(() => printer.jobs.length > before && printer.jobs.at(-1).state === 9, 'URF job', 30000, 20);
    const job = printer.jobs.at(-1);
    assert(job.format === 'image/urf', `format ${job.format}`);
    const codes = qrCodes(job.pages[0]);
    assert(codes.includes('ORB-1002'), `QR ${JSON.stringify(codes)}`);
    await page.waitForSelector('main.success, .success', { timeout: 20000 });
    printer.opts.formats = 'pwg';
    await api('POST', `/api/printers/${ippPrinterId}/refresh`, { token: staff });
    return `URF page ${job.pages[0].width}x${job.pages[0].height}, QR → ORB-1002; printer switched back to PWG`;
  });

  await step('out of paper: kiosk shows a clear error; after loading paper "Retry" prints', async () => {
    printer.setMediaEmpty(true);
    await api('POST', `/api/printers/${ippPrinterId}/refresh`, { token: staff });
    const home = page.locator('button:has-text("Done"), button:has-text("Start over"), button:has-text("Finish")');
    if (await home.count()) await home.first().click();
    await page.waitForSelector('main.attract', { timeout: 20000 });
    const before = printer.jobs.length;
    await searchAndOpen('venkatarag', 'Venkataraghavan');
    await tapPrint();
    await page.waitForSelector('main.printing.error', { timeout: 30000 });
    const msg = await page.locator('main.printing .msg').innerText();
    assert(/paper/i.test(msg), `error text: ${msg}`);
    await shot('out-of-paper');
    assert(printer.jobs.length === before, 'a job was sent while out of paper');
    printer.setMediaEmpty(false);
    await api('POST', `/api/printers/${ippPrinterId}/refresh`, { token: staff });
    await page.click('main.printing button:has-text("Retry")');
    await waitUntil(() => printer.jobs.length > before && printer.jobs.at(-1).state === 9, 'job after paper reload', 30000, 20);
    const codes = qrCodes(printer.jobs.at(-1).pages[0]);
    assert(codes.includes('ORB-1022'), `QR ${JSON.stringify(codes)}`);
    await page.waitForSelector('main.success, .success', { timeout: 20000 });
    writeFileSync(join(DOCS, 'printed-a6-long-name.png'), encodePng(printer.jobs.at(-1).pages[0], { dpi: 300 }));
    return `kiosk said: "${msg.trim()}"`;
  });

  await step('on-site software: POST /api/v1/print with X-Api-Key (idempotent requestId) → printed', async () => {
    const before = printer.jobs.length;
    const body = { code: 'ORB-1003', requestId: 'onsite-req-0001' };
    const r = await api('POST', '/api/v1/print', { apiKey, body });
    assert(r.status === 202, `v1/print ${r.status} ${JSON.stringify(r.body)}`);
    const again = await api('POST', '/api/v1/print', { apiKey, body });
    assert(again.status === 200 && again.body.duplicate === true, `repeat ${again.status} ${JSON.stringify(again.body).slice(0, 200)}`);
    const bad = await api('POST', '/api/v1/print', { apiKey: 'obk_wrong', body });
    assert(bad.status === 401, `bad key ${bad.status}`);
    // inline attendee (upsert then print), as their software does for on-the-spot registrations
    const inline = await api('POST', '/api/v1/print', { apiKey, body: { attendee: { code: 'EXT-9001', first: 'Rohit', last: 'Malhotra', company: 'Paytm', category: 'DELEGATE' }, requestId: 'onsite-req-0002' } });
    assert(inline.status === 202, `inline ${inline.status} ${JSON.stringify(inline.body).slice(0, 200)}`);
    await waitUntil(() => printer.jobs.slice(before).filter((j) => j.state === 9).length >= 2, 'two API jobs', 30000, 50);
    const codes = printer.jobs.slice(before).flatMap((j) => qrCodes(j.pages[0]));
    assert(codes.includes('ORB-1003') && codes.includes('EXT-9001'), `QRs ${JSON.stringify(codes)}`);
    assert(printer.jobs.length - before === 2, `expected exactly 2 jobs (requestId dedupe), got ${printer.jobs.length - before}`);
    const status = await api('GET', '/api/v1/jobs/onsite-req-0001', { apiKey });
    return `2 jobs printed, duplicate requestId not reprinted; v1 job lookup → ${status.status} ${status.body.state ?? ''}`;
  });

  await step('webhooks delivered to the local receiver with valid X-Orbit-Signature', async () => {
    await waitUntil(() => hooks.some((h) => JSON.parse(h.body).type === 'print.done' && JSON.parse(h.body).requestId === 'onsite-req-0001'), 'print.done webhook for the API request', 20000);
    const types = new Map();
    for (const h of hooks) {
      const sig = String(h.headers['x-orbit-signature'] ?? '');
      const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sig);
      assert(m, `signature header ${sig}`);
      const expect = createHmac('sha256', webhookSecret).update(`${m[1]}.${h.body}`).digest('hex');
      assert(expect === m[2], `bad signature on ${h.headers['x-orbit-event']}`);
      assert(Math.abs(Date.now() / 1000 - Number(m[1])) < 300, 'timestamp skew');
      const t = JSON.parse(h.body).type;
      types.set(t, (types.get(t) ?? 0) + 1);
    }
    for (const t of ['checkin', 'registered', 'print.queued', 'print.done']) assert(types.has(t), `no ${t} webhook (got ${[...types.keys()]})`);
    return `${hooks.length} deliveries, all signatures valid: ${[...types].map(([k, v]) => `${k}×${v}`).join(', ')}`;
  });

  await step('cups backend (fake Pantum CUPS queue on PATH): discover, add, print with driver options', async () => {
    const d = await api('POST', '/api/printers/discover', { token: staff, body: { timeoutMs: 500 } });
    assert(d.status === 200 && d.body.cups.available, `discover ${JSON.stringify(d.body).slice(0, 300)}`);
    const add = await api('POST', '/api/printers', { token: staff, body: { backend: 'cups', queue: 'Pantum_BP2310', name: 'Pantum BP2310 (CUPS)' } });
    assert(add.status === 201, `add cups ${add.status} ${JSON.stringify(add.body).slice(0, 300)}`);
    const prof = await api('POST', '/api/media-profiles', { token: staff, body: { name: 'Non-tear synthetic A6', printerId: add.body.id, pageSize: 'A6', mediaType: 'Thick', inputSlot: 'Manual', darkness: '4' } });
    assert(prof.status === 201, `profile ${prof.status} ${JSON.stringify(prof.body).slice(0, 300)}`);
    const p = await api('POST', '/api/print', { token: staff, body: { code: 'ORB-1004', printerId: add.body.id, profileId: prof.body.id } });
    assert(p.status === 202, `print ${p.status}`);
    const job = await waitUntil(async () => {
      const j = (await api('GET', `/api/jobs/${p.body.job.id}`, { token: staff })).body;
      return ['done', 'failed'].includes(j.state) ? j : null;
    }, 'cups job', 30000, 200);
    assert(job.state === 'done', `cups job ${job.state} ${job.error}`);
    const opts = readFileSync(join(fakeCupsDir, 'spool', `${job.externalId ?? job.ippJobId}.options`), 'utf8');
    for (const o of ['PageSize=A6', 'MediaType=Thick', 'InputSlot=Manual']) assert(opts.includes(o), `lp options missing ${o}: ${opts}`);
    return `lp got: ${opts.trim().split('\n').join(' ')}`.slice(0, 300);
  });

  await step('usb-direct backend (fake /dev/usb/lp0): discover, add, print; driver decoder reads the job', async () => {
    const d = await api('POST', '/api/printers/discover', { token: staff, body: { timeoutMs: 500 } });
    assert(d.body.usbDirect?.length === 1 && d.body.usbDirect[0].supported, `usbDirect ${JSON.stringify(d.body.usbDirect)}`);
    const add = await api('POST', '/api/printers', { token: staff, body: { backend: 'usb-direct', uri: join(usbDev, 'lp0'), name: 'Pantum BP2310 (USB direct)' } });
    assert(add.status === 201, `add usb ${add.status} ${JSON.stringify(add.body).slice(0, 300)}`);
    const prof = await api('POST', '/api/media-profiles', { token: staff, body: { name: 'A6 card 200gsm (USB)', printerId: add.body.id, pageSize: 'A6', mediaType: 'Cardstock', darkness: '4' } });
    assert(prof.status === 201, `profile ${prof.status} ${JSON.stringify(prof.body).slice(0, 300)}`);
    const t0 = Date.now();
    const p = await api('POST', '/api/print', { token: staff, body: { code: 'ORB-1005', printerId: add.body.id, profileId: prof.body.id } });
    const job = await waitUntil(async () => {
      const j = (await api('GET', `/api/jobs/${p.body.job.id}`, { token: staff })).body;
      return ['done', 'failed'].includes(j.state) ? j : null;
    }, 'usb-direct job', 30000, 100);
    results.timings.usbDirectA6At600dpiJobMs = Date.now() - t0;
    assert(job.state === 'done', `usb job ${job.state} ${job.error}`);
    const dec = decodePantumJob(new Uint8Array(readFileSync(join(usbDev, 'lp0'))));
    assert(dec.pages.length === 1 && dec.pages[0].dotCount > 0, 'decoded usb job');
    return `Pantum job decoded: ${dec.pages.length} page, paperCode 0x${dec.pages[0].paperCode.toString(16)}, density ${dec.density}`;
  });

  await step('kiosk usb-direct path: tablet drives a (mocked WebUSB) BP2310 itself — 600 dpi Pantum job, QR = code', async () => {
    // A fake Pantum on navigator.usb (vendor 0x232b, printer class), already permitted for this origin,
    // so the kiosk re-opens it silently like a tablet that was set up once.
    await ctx.addInitScript(() => {
      const ID = 'MFG:Pantum;CMD:GDI;MDL:BP2310 series;CLS:PRINTER;DES:Pantum BP2310 series;';
      const chunks = [];
      window.__usbChunks = chunks;
      const dev = {
        vendorId: 0x232b, productId: 0x0012, opened: false, configuration: null,
        configurations: [{ configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 7, interfaceSubclass: 1, interfaceProtocol: 2,
          endpoints: [{ endpointNumber: 1, direction: 'out', type: 'bulk', packetSize: 512 }, { endpointNumber: 2, direction: 'in', type: 'bulk', packetSize: 512 }] }] }] }],
        async open() { this.opened = true; },
        async close() { this.opened = false; },
        async selectConfiguration() { this.configuration = this.configurations[0]; },
        async claimInterface() {}, async releaseInterface() {}, async selectAlternateInterface() {}, async clearHalt() {},
        async controlTransferIn(setup) {
          if (setup.request === 0) {
            const body = new TextEncoder().encode(ID);
            const b = new Uint8Array(body.length + 2);
            b[0] = (b.length >> 8) & 0xff; b[1] = b.length & 0xff; b.set(body, 2);
            return { status: 'ok', data: new DataView(b.buffer) };
          }
          return { status: 'ok', data: new DataView(new Uint8Array([0x18]).buffer) };
        },
        async transferOut(_ep, data) {
          const u8 = data instanceof Uint8Array ? data : new Uint8Array(data.buffer ?? data);
          chunks.push(u8.slice());
          return { status: 'ok', bytesWritten: u8.byteLength };
        },
      };
      const usb = new EventTarget();
      usb.getDevices = async () => [dev];
      usb.requestDevice = async () => dev;
      Object.defineProperty(navigator, 'usb', { value: usb, configurable: true });
      try { localStorage.setItem('orbit.kiosk.printPath', 'usb-direct'); } catch {}
    });
    await page.reload();
    await page.waitForSelector('main.attract', { timeout: 30000 });
    await searchAndOpen('tanaka', 'Hiroshi');
    await page.waitForSelector('.paper.ready', { timeout: 20000 }).catch(() => undefined);
    const t0 = Date.now();
    await page.click('[data-testid="print"]');
    await page.waitForSelector('main.success, .success', { timeout: 60000 });
    results.timings.kioskUsbDirectTapToWrittenMs = Date.now() - t0;
    const b64 = await page.evaluate(() => {
      const all = window.__usbChunks;
      const n = all.reduce((a, c) => a + c.length, 0);
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of all) { out.set(c, o); o += c.length; }
      let s = '';
      for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
      return btoa(s);
    });
    const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    assert(bytes.length > 1000, `only ${bytes.length} bytes written over WebUSB`);
    const dec = decodePantumJob(bytes);
    assert(dec.pages.length === 1 && dec.unknownBytes === 0, `decoded ${dec.pages.length} pages, ${dec.unknownBytes} unknown bytes`);
    const pb = dec.pages[0].bitmap;
    const gray = { width: pb.width, height: pb.height, data: new Uint8Array(pb.width * pb.height) };
    for (let y = 0; y < pb.height; y++) for (let x = 0; x < pb.width; x++) gray.data[y * pb.width + x] = pb.data[y * pb.stride + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255;
    const small = scaleBitmap(gray, Math.round(gray.width / 3), Math.round(gray.height / 3));
    const codes = qrCodes(small);
    assert(codes.includes('ORB-1004'), `QR from the Pantum raster: ${JSON.stringify(codes)}`);
    writeFileSync(join(DOCS, 'printed-a6-usb-direct.png'), encodePng(scaleBitmap(gray, 1240, Math.round((1240 * gray.height) / gray.width)), { dpi: 300 }));
    await page.evaluate(() => localStorage.removeItem('orbit.kiosk.printPath'));
    return `${bytes.length} bytes over WebUSB; page ${pb.width}x${pb.height} @600 dpi, paperCode 0x${dec.pages[0].paperCode.toString(16)}, QR → ORB-1004`;
  });

  await step('no page errors in the kiosk', async () => {
    const real = pageErrors.filter((e) => !/favicon|ERR_ABORTED/.test(e));
    // 401 = before pairing, or a staff session ended while a request was in flight (the kiosk retries it
    // with its kiosk token); anything else is an API mismatch.
    const unexpected = httpErrors.filter((e) => !/^401 /.test(e));
    assert(real.length === 0 && unexpected.length === 0, [...real, ...unexpected].join(' | '));
    return `HTTP errors seen: ${httpErrors.join(', ') || 'none'}`;
  });

  // server-side render+encode budget, measured on this machine (Node)
  await step('render + encode budget (Node, A6 @300 dpi)', async () => {
    const { getBuiltinTemplate, renderBadge, encodePwgRaster } = await import('../core/src/index.ts');
    const { loadDefaultFonts } = await import('../core/src/node/index.ts');
    const fonts = await loadDefaultFonts();
    const t = getBuiltinTemplate('a6-portrait');
    const times = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      const pg = renderBadge(t, { code: `ORB-${i}`, first: 'Ananya', last: 'Krishnamurthy', company: 'Tata Consultancy Services', title: 'CTO', category: 'VIP' }, { fonts, dpi: 300 });
      encodePwgRaster([pg], { dpi: 300 });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    results.timings.nodeRenderEncodeA6Ms = Math.round(times[5]);
  });
} finally {
  results.finishedAt = new Date().toISOString();
  results.pass = results.steps.every((s) => s.pass);
  results.webhooks = hooks.length;
  writeFileSync(join(DOCS, 'e2e-results.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close().catch(() => undefined);
  station.kill('SIGTERM');
  await new Promise((r) => station.once('exit', r));
  await printer.close();
  hookServer.close();
  if (!results.pass) console.log('--- station log ---\n' + stationLog.slice(-4000));
  if (!process.env.E2E_KEEP) rmSync(tmp, { recursive: true, force: true });
  else log(`kept ${tmp}`);
  log(JSON.stringify(results.timings, null, 2));
  log(results.pass ? 'ALL STEPS PASSED' : 'SOME STEPS FAILED');
  process.exitCode = results.pass ? 0 : 1;
}
