import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HelperClient } from '../src/client.ts';
import { DEFAULTS, type HelperConfig, loadConfig } from '../src/config.ts';
import { silentLog } from '../src/log.ts';
import { pair, PairError } from '../src/pair.ts';
import { FakeHub, HUB_URL } from './fake-hub.ts';
import { fakeSys } from './fake-sys.ts';

let hub: FakeHub;
let dir: string;
const clients: HelperClient[] = [];

beforeAll(async () => {
  hub = new FakeHub();
  await hub.listen();
  dir = await mkdtemp(path.join(os.tmpdir(), 'orbit-helper-'));
});
afterAll(async () => {
  await hub.close();
  await rm(dir, { recursive: true, force: true });
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.stop()));
  hub.messages = [];
  hub.rejectWs = false;
});

function cfg(over: Partial<HelperConfig> = {}): HelperConfig {
  return { ...DEFAULTS, hubUrl: HUB_URL, token: hub.token, deviceId: 'dev-helper-1', deviceName: 'Test Mac', syncClipboard: false, ...over };
}

function startClient(over: Partial<HelperConfig> = {}, sysPlatform: NodeJS.Platform = 'darwin') {
  const fake = fakeSys(sysPlatform);
  const client = new HelperClient({ cfg: cfg(over), sys: fake.sys, log: silentLog, backoff: { baseMs: 50, maxMs: 200 }, clipboardPollMs: 40 });
  clients.push(client);
  client.start();
  return { client, ...fake };
}

describe('pairing', () => {
  it('starts as a helper, retries a wrong code, stores the token with mode 600', async () => {
    const file = path.join(dir, 'pair', 'helper.json');
    const answers = ['111111', hub.code];
    const lines: string[] = [];
    const result = await pair({ hubUrl: `${HUB_URL}/`, name: "Akash's MacBook", configFile: file, platform: 'darwin', prompt: async () => answers.shift() ?? '', print: (l) => lines.push(l) });

    expect(hub.pairStarts.at(-1)).toEqual({ name: "Akash's MacBook", kind: 'helper', platform: 'macos' });
    expect(result.token).toBe(hub.token);
    expect(lines.some((l) => /Wrong code/.test(l))).toBe(true);
    const saved = await loadConfig(file);
    expect(saved).toMatchObject({ hubUrl: HUB_URL, deviceId: 'dev-helper-1', deviceName: "Akash's MacBook", allowRun: false });
    expect(JSON.parse(await readFile(file, 'utf8')).token).toBe(hub.token);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('keeps local safety settings when re-pairing', async () => {
    const file = path.join(dir, 'pair', 'helper.json');
    const { saveConfig } = await import('../src/config.ts');
    await saveConfig(cfg({ allowRun: true, allowedCommands: ['git'] }), file);
    const result = await pair({ hubUrl: HUB_URL, name: 'Again', configFile: file, platform: 'linux', prompt: async () => hub.code, print: () => undefined });
    expect(result.allowRun).toBe(true);
    expect(result.allowedCommands).toEqual(['git']);
    expect(hub.pairStarts.at(-1)?.platform).toBe('linux');
  });

  it('aborts on empty input and reports unreachable hubs clearly', async () => {
    const file = path.join(dir, 'p2', 'helper.json');
    await expect(pair({ hubUrl: HUB_URL, name: 'X', configFile: file, prompt: async () => '', print: () => undefined })).rejects.toThrow('cancelled');
    await expect(pair({ hubUrl: 'http://127.0.0.1:1', name: 'X', configFile: file, prompt: async () => '1', print: () => undefined })).rejects.toBeInstanceOf(PairError);
  });
});

describe('websocket client', () => {
  it('connects with the token and reports status + capabilities', async () => {
    startClient();
    const status = await hub.waitFor(() => hub.messages.find((m) => m.t === 'helper.status'));
    if (status.t !== 'helper.status') throw new Error('unreachable');
    expect(status.status.platform).toBe('macos');
    expect(status.status.batteryPct).toBe(64);
    expect(status.status.charging).toBe(false);
    expect(status.capabilities).toEqual(expect.arrayContaining(['notify', 'open_url', 'status']));
    expect(status.capabilities).not.toContain('run');
  });

  it('answers helper.request round-trips (notify, clipboard, status, unknown action)', async () => {
    const { calls, state } = startClient({ syncClipboard: true });
    const n = await hub.request('notify', { title: 'Hi; rm -rf /', body: '$(whoami)' });
    expect(n).toMatchObject({ ok: true, result: { shown: true, via: 'osascript' } });
    const osa = calls.find((c) => c.file === 'osascript')!;
    expect(osa.args.slice(-2)).toEqual(['Hi; rm -rf /', '$(whoami)']); // passed as data, not code

    expect(await hub.request('clipboard.set', { text: 'from tablet' })).toMatchObject({ ok: true });
    expect(state.clipboard).toBe('from tablet');
    expect(await hub.request('clipboard.get')).toMatchObject({ ok: true, result: { text: 'from tablet' } });

    const s = await hub.request('status');
    expect(s.ok).toBe(true);
    expect((s.result as { capabilities: string[] }).capabilities).toContain('clipboard');

    const bad = await hub.request('format_disk' as never);
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('Unsupported') });
  });

  it('refuses run unless allowRun is set', async () => {
    const { calls } = startClient({ allowRun: false });
    const r = await hub.request('run', { command: 'echo hi' });
    expect(r).toEqual({ t: 'helper.response', requestId: r.requestId, ok: false, error: 'run disabled on this device' });
    expect(calls.find((c) => c.file === 'echo')).toBeUndefined();
  });

  it('runs approved commands for real when allowRun is set (no shell)', async () => {
    const fake = fakeSys(process.platform);
    const { realExec } = await import('../src/exec.ts');
    fake.sys.exec = realExec;
    const client = new HelperClient({ cfg: cfg({ allowRun: true }), sys: fake.sys, log: silentLog });
    clients.push(client);
    client.start();
    const r = await hub.request('run', { command: `"${process.execPath}" -e 'console.log("hi " + process.argv[1]); console.error("warn")' '$(whoami)'` }, 15_000);
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ exitCode: 0, stdout: 'hi $(whoami)\n', stderr: 'warn\n', timedOut: false, truncated: false });

    const missing = await hub.request('run', { command: 'definitely-not-a-real-binary-xyz --flag' }, 15_000);
    expect(missing).toMatchObject({ ok: false, error: expect.stringContaining('Command not found') });

    const piped = await hub.request('run', { command: 'ls | wc -l' });
    expect(piped).toMatchObject({ ok: false, error: expect.stringContaining('shell mode is off') });
  });

  it('open_url rejects non-http(s) URLs and opens web links', async () => {
    const { calls } = startClient();
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://share/x', 'not a url', '']) {
      const r = await hub.request('open_url', { url });
      expect(r.ok, url).toBe(false);
    }
    expect(calls.find((c) => c.file === 'open')).toBeUndefined();
    const ok = await hub.request('open_url', { url: 'https://example.com/a b' });
    expect(ok).toMatchObject({ ok: true, result: { opened: 'https://example.com/a%20b' } });
    expect(calls.find((c) => c.file === 'open')?.args).toEqual(['https://example.com/a%20b']);
  });

  it('pushes clipboard changes but not the hub’s own clipboard.set echo', async () => {
    const { state } = startClient({ syncClipboard: true });
    await hub.waitFor(() => hub.sockets.length > 0);
    await new Promise((r) => setTimeout(r, 120)); // baseline poll
    state.clipboard = 'copied on mac';
    const pushed = await hub.waitFor(() => hub.messages.find((m) => m.t === 'helper.clipboard'));
    expect(pushed).toEqual({ t: 'helper.clipboard', text: 'copied on mac' });

    await hub.request('clipboard.set', { text: 'from hub' });
    await new Promise((r) => setTimeout(r, 200));
    const pushes = hub.messages.filter((m) => m.t === 'helper.clipboard');
    expect(pushes).toHaveLength(1);
  });

  it('reconnects after the hub drops the connection', async () => {
    const { client } = startClient();
    await hub.waitFor(() => hub.sockets.length === 1);
    const before = hub.connections;
    let disconnects = 0;
    client.on('disconnected', () => disconnects++);
    hub.sockets[0].terminate();
    await hub.waitFor(() => hub.connections > before && hub.sockets.length === 1 && client.connected, 3000);
    expect(disconnects).toBe(1);
    // still serves requests on the new socket
    expect(await hub.request('notify', { title: 'back' })).toMatchObject({ ok: true });
  });

  it('backs off on a rejected token and stops cleanly', async () => {
    hub.rejectWs = true;
    const fake = fakeSys();
    const client = new HelperClient({ cfg: cfg(), sys: fake.sys, log: silentLog, backoff: { baseMs: 20, maxMs: 40 }, authFailureDelayMs: 60_000 });
    clients.push(client);
    const failed = new Promise((r) => client.once('auth-failed', r));
    const before = hub.connections;
    client.start();
    await failed;
    await new Promise((r) => setTimeout(r, 200));
    expect(hub.connections).toBe(before); // no hammering during the long auth-failure delay
    await client.stop();
    expect(client.connected).toBe(false);
  });
});
