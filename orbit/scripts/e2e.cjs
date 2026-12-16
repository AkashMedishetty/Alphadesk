#!/usr/bin/env node
// Full-system end-to-end: real hub (mock AI, demo data) + built client in Chromium + real desktop helper.
//
//   ORBIT_URL=http://localhost:8810 ORBIT_SETUP_SECRET=test node scripts/e2e.cjs
//
// Needs a FRESH hub (no users yet) started with ORBIT_DEMO=1 and no ANTHROPIC_API_KEY, serving client/dist.
// Writes the owner token to $ORBIT_TOKEN_OUT (if set) so perf/screenshot scripts can reuse the session.
// Uses the preinstalled `playwright` package (chromium).
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = process.env.ORBIT_URL || 'http://localhost:8810';
const SECRET = process.env.ORBIT_SETUP_SECRET || 'test';
const ROOT = path.resolve(__dirname, '..');
const results = [];
let token = '';

function step(name, ok, note = '') {
  results.push({ step: name, pass: !!ok, note });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? ' — ' + note : ''}`);
}
async function api(method, p, body) {
  const res = await fetch(BASE + '/api' + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}
async function until(fn, timeoutMs = 10000, every = 150) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = undefined;
    }
    await new Promise((r) => setTimeout(r, every));
  }
  return last;
}
async function attempt(name, fn) {
  try {
    const note = await fn();
    step(name, true, typeof note === 'string' ? note : '');
  } catch (e) {
    step(name, false, (e && e.message) || String(e));
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function runCommand(page, text) {
  await page.click('#cmd');
  await page.fill('#cmd', text);
  const t0 = Date.now();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role=dialog] .q', { timeout: 5000 });
  const visibleMs = Date.now() - t0;
  // Wait for the hub's real command id to replace the optimistic one, then for a terminal state.
  const cmd = await until(async () => {
    const { json } = await api('GET', '/commands?limit=20');
    const c = Array.isArray(json) ? json.find((x) => x.text === text) : undefined;
    return c && ['done', 'waiting_approval', 'error'].includes(c.state) ? c : undefined;
  }, 15000);
  assert(cmd, `command "${text}" did not finish`);
  assert(cmd.state !== 'error', `command errored: ${cmd.answer}`);
  // The sheet shows the streamed answer.
  await page.waitForFunction(() => (document.querySelector('[role=dialog] .answer')?.textContent ?? '').trim().length > 10, null, { timeout: 8000 });
  return { cmd, visibleMs };
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_CONNECTION|WebSocket/.test(m.text()) && errors.push('console: ' + m.text()));
  let helperProc;
  let helperDevice;

  await attempt('onboarding → "Set up this hub" bootstrap', async () => {
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await page.click('text=Set up this hub');
    const inputs = page.locator('form input');
    await inputs.nth(0).fill('Akash');
    await inputs.nth(1).fill('Lenovo Tab 4 8 Plus');
    await inputs.nth(2).fill(SECRET);
    await page.click('button[type=submit]');
    await page.waitForSelector('.now', { timeout: 8000 });
    token = await page.evaluate(() => localStorage.getItem('orbit.token'));
    assert(token, 'no token stored');
    if (process.env.ORBIT_TOKEN_OUT) fs.writeFileSync(process.env.ORBIT_TOKEN_OUT, token);
  });

  await attempt('Now screen renders seeded data over WS', async () => {
    await page.waitForFunction(() => [...document.querySelectorAll('[role=status].pill')].some((p) => /Live/.test(p.textContent ?? '')), null, { timeout: 8000 });
    await page.waitForFunction(() => /Mehta|Kapoor/.test(document.querySelector('.now')?.textContent ?? ''), null, { timeout: 8000 });
    const { json } = await api('GET', '/snapshot');
    assert(json.events.length >= 5 && json.runsheet.length >= 7, 'seed missing');
    return `${json.events.length} events, ${json.runsheet.length} run-sheet items, ${json.inbox.length} inbox`;
  });

  await attempt('command "remind me to call the florist at 4pm" → reminder appears', async () => {
    const { cmd, visibleMs } = await runCommand(page, 'remind me to call the florist at 4pm');
    const { json } = await api('GET', '/reminders');
    const r = json.find((x) => /florist/i.test(x.text));
    assert(r, 'reminder not stored: ' + cmd.answer);
    const due = new Date(r.dueAt);
    await page.keyboard.press('Escape');
    await page.evaluate(() => (location.hash = '#/reminders'));
    await page.waitForFunction(() => /call the florist/i.test(document.querySelector('main')?.textContent ?? document.body.textContent), null, { timeout: 5000 });
    return `sheet visible in ${visibleMs} ms; due ${due.toISOString()} ("${r.text}")`;
  });

  let waApproval;
  await attempt('command "draft a whatsapp to the florist…" → approval appears', async () => {
    await page.evaluate(() => (location.hash = '#/'));
    const { cmd } = await runCommand(page, 'draft a whatsapp to the florist saying we need 20 more garlands');
    assert(cmd.approvalIds.length > 0, 'no approval created: ' + cmd.answer);
    const { json } = await api('GET', '/approvals');
    waApproval = json.find((a) => cmd.approvalIds.includes(a.id) && a.kind === 'send_whatsapp');
    assert(waApproval, 'no send_whatsapp approval');
    await page.waitForSelector('[role=dialog] .aps .ap', { timeout: 5000 });
    return `${waApproval.title}: "${waApproval.editableText}"`;
  });

  await attempt('edit approval text → approve → outbound inbox message recorded (not sent)', async () => {
    assert(waApproval, 'no approval from previous step');
    await page.keyboard.press('Escape');
    await page.evaluate((id) => (location.hash = '#/approvals/' + id), waApproval.id);
    await page.waitForSelector('textarea.msg', { timeout: 5000 });
    const edited = 'Hi! Please send 20 more marigold garlands by 5pm today. Thanks — Akash (edited)';
    await page.fill('textarea.msg', edited);
    await page.click('.decide .btn.grow');
    const done = await until(async () => {
      const { json } = await api('GET', '/approvals');
      const a = json.find((x) => x.id === waApproval.id);
      return a && a.state !== 'pending' && a.state !== 'approved' ? a : undefined;
    });
    assert(done && done.state === 'executed', 'approval state ' + (done && done.state) + ' ' + (done && done.result));
    const { json: inbox } = await api('GET', '/inbox');
    const out = inbox.find((m) => m.direction === 'out' && m.body.includes('(edited)'));
    assert(out, 'outbound message not recorded');
    assert(/not sent/i.test(out.body), 'missing not-sent marker');
    await page.waitForSelector('.result.pill', { timeout: 5000 });
    // Thread appears in the inbox UI.
    await page.evaluate(() => (location.hash = '#/inbox'));
    await page.waitForFunction(() => /garlands/i.test(document.body.textContent), null, { timeout: 5000 });
    return `result: ${done.result}`;
  });

  let session;
  await attempt('command "run a simulation of guest arrivals…" → approval → approve → session live log', async () => {
    await page.evaluate(() => (location.hash = '#/'));
    const { cmd } = await runCommand(page, 'run a simulation of guest arrivals for the Sharma wedding');
    const { json } = await api('GET', '/approvals');
    const ap = json.find((a) => cmd.approvalIds.includes(a.id) && a.kind === 'agent_session');
    assert(ap, 'no agent_session approval: ' + cmd.answer);
    await page.keyboard.press('Escape');
    await page.evaluate((id) => (location.hash = '#/approvals/' + id), ap.id);
    await page.waitForSelector('.decide .btn.grow');
    await page.click('.decide .btn.grow');
    const decided = await until(async () => {
      const { json: list } = await api('GET', '/approvals');
      const a = list.find((x) => x.id === ap.id);
      return a && a.state === 'executed' && a.payload.sessionId ? a : undefined;
    });
    assert(decided, 'agent_session approval did not execute');
    await page.evaluate((id) => (location.hash = '#/sessions/' + id), decided.payload.sessionId);
    await page.waitForSelector('[role=log]', { timeout: 5000 });
    const lines = await page.waitForFunction(() => {
      const n = document.querySelector('[role=log]')?.children.length ?? 0;
      return n >= 4 ? n : false;
    }, null, { timeout: 15000 });
    session = decided.payload.sessionId;
    return `session ${session}: ${await lines.jsonValue()} live log lines`;
  });

  await attempt('open the live event → Day-of mode', async () => {
    await page.evaluate(() => (location.hash = '#/events'));
    await page.click('.chip:has-text("Live")').catch(() => {});
    await page.click('a.ev.live', { timeout: 5000 });
    await page.locator('text=Day-of mode >> visible=true').first().click(); // list screens stay mounted (hidden)
    await page.waitForFunction(() => location.hash.endsWith('/live'), null, { timeout: 3000 });
    await page.waitForFunction(() => /Now|Next/i.test(document.body.textContent), null, { timeout: 3000 });
    return 'day-of screen open';
  });

  await attempt('Devices page lists devices', async () => {
    await page.keyboard.press('Escape').catch(() => {});
    await page.evaluate(() => (location.hash = '#/devices'));
    await page.waitForSelector('.dev.card', { timeout: 5000 });
    return `${await page.locator('.dev.card').count()} device cards`;
  });

  // ── desktop helper: pair + run against the real hub ──
  const helperDir = path.join(ROOT, 'helper');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-e2e-helper-'));
  const helperEnv = {
    ...process.env,
    ORBIT_HELPER_CONFIG: path.join(tmp, 'helper.json'),
    // Sandbox has no desktop notification daemon: give the helper a stand-in `notify-send` that records calls.
    PATH: `${path.join(tmp, 'bin')}:${process.env.PATH}`,
  };
  fs.mkdirSync(path.join(tmp, 'bin'));
  fs.writeFileSync(path.join(tmp, 'bin', 'notify-send'), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${path.join(tmp, 'notify.log')}"\n`, { mode: 0o755 });

  await attempt('helper pair (code shown only on the owner device)', async () => {
    const pair = spawn(process.execPath, ['bin/orbit-helper.mjs', 'pair', '--hub', BASE, '--name', 'E2E Linux box'], { cwd: helperDir, env: helperEnv, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    pair.stdout.on('data', (d) => (out += d));
    pair.stderr.on('data', (d) => (out += d));
    await until(() => /Pairing code/i.test(out), 15000);
    // The code is never stored in /api/notices (viewers could read it): it reaches owner devices only,
    // as a live notice — here the owner page's toast.
    const { json: shared } = await api('GET', '/notices?limit=50');
    assert(!shared.some((n) => /Pairing code/i.test(n.title)), 'pairing code leaked into shared notices');
    const shown = await page.waitForFunction(() => {
      const m = document.body.textContent.match(/Pairing code:\s*(\d{3})\s?(\d{3})/);
      return m ? m[1] + m[2] : null;
    }, null, { timeout: 10000 });
    const code = await shown.jsonValue();
    pair.stdin.write(code + '\n');
    const code_ = await new Promise((r) => pair.on('exit', r));
    assert(code_ === 0, 'pair exited ' + code_ + ': ' + out);
    return 'paired with code from notice';
  });

  await attempt('helper run → device online in UI with capabilities', async () => {
    helperProc = spawn(process.execPath, ['bin/orbit-helper.mjs', 'run'], { cwd: helperDir, env: helperEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let hout = '';
    helperProc.stdout.on('data', (d) => (hout += d));
    helperProc.stderr.on('data', (d) => (hout += d));
    helperDevice = await until(async () => {
      const { json } = await api('GET', '/devices');
      return json.find((d) => d.kind === 'helper' && d.online && d.capabilities.includes('notify'));
    }, 15000);
    assert(helperDevice, 'helper did not come online: ' + hout);
    await page.waitForFunction((name) => [...document.querySelectorAll('.dev.card:not(.off)')].some((c) => c.textContent.includes(name)), 'E2E Linux box', { timeout: 5000 });
    return `${helperDevice.name}: [${helperDevice.capabilities.join(', ')}] status keys: ${Object.keys(helperDevice.status || {}).join(',')}`;
  });

  await attempt("'status' action round-trips via REST", async () => {
    assert(helperDevice, 'no helper');
    const { status, json } = await api('POST', `/devices/${helperDevice.id}/action`, { action: 'status', args: {} });
    assert(status === 200 && json.ok, `status ${status} ${JSON.stringify(json)}`);
    return `hostname=${json.result && json.result.status && json.result.status.hostname}, caps=${json.result && (json.result.capabilities || []).join(',')}`;
  });

  await attempt("'notify' action round-trips from the Devices UI", async () => {
    assert(helperDevice, 'no helper');
    const card = page.locator('.dev.card', { hasText: 'E2E Linux box' });
    await card.locator('button:has-text("Notify")').click();
    await page.waitForSelector('[role=dialog] form input', { timeout: 3000 });
    await page.fill('[role=dialog] form input', 'Guests arriving in 10');
    await page.click('[role=dialog] form button[type=submit]');
    const logged = await until(() => {
      try {
        return fs.readFileSync(path.join(tmp, 'notify.log'), 'utf8');
      } catch {
        return '';
      }
    }, 8000);
    const toasts = await page.evaluate(() => [...document.querySelectorAll('.toast, [role=alert], [role=status]')].map((t) => t.textContent.trim()).join(' | '));
    assert(/Guests arriving in 10/.test(logged || ''), 'notify-send not invoked; toasts: ' + toasts);
    await page.waitForFunction(() => /Sent to E2E Linux box/.test(document.body.textContent), null, { timeout: 5000 });
    return 'notification shown on helper; success toast in UI';
  });

  await attempt('reload paints from cached snapshot', async () => {
    await page.evaluate(() => (location.hash = '#/'));
    await page.waitForTimeout(1200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.now', { timeout: 3000 });
  });

  if (helperProc) helperProc.kill('SIGTERM');
  await browser.close();
  step('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  if (process.env.ORBIT_E2E_JSON) fs.writeFileSync(process.env.ORBIT_E2E_JSON, JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `\n${failed} step(s) failed` : '\nall e2e steps passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
