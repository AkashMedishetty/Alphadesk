/** Test helpers: temp data dirs, a station on the assigned test port, HTTP helpers, fake CUPS env. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { StationConfig } from '../src/config.ts';
import { silentLogger } from '../src/log.ts';
import { createExec } from '../src/printers/exec.ts';
import { createStation, type Station, type StationOptions } from '../src/station.ts';

export const here = dirname(fileURLToPath(import.meta.url));
export const FAKE_CUPS_BIN = join(here, 'fake-cups');

/** Ports assigned to the station test suite: 7301-7309 (files run sequentially). */
export const PORTS = { station: 7301, printer: 7302, webhook: 7303, source: 7304, hub: 7305, mdns: 7306, station2: 7307, printer2: 7308 } as const;

export function tempDir(prefix = 'station-test-'): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function fakeCupsExec(stateDir: string) {
  return createExec({ ...process.env, PATH: `${FAKE_CUPS_BIN}:${process.env.PATH}`, FAKE_CUPS_DIR: stateDir });
}

export function testConfig(dataDir: string, over: Partial<StationConfig> = {}): StationConfig {
  return {
    port: PORTS.station,
    host: '127.0.0.1',
    dataDir,
    pin: '2468',
    kioskDist: join(dataDir, 'kiosk-dist'),
    corsOrigins: [],
    dev: false,
    logLevel: 'silent',
    ...over,
  };
}

export interface TestStation {
  station: Station;
  url: string;
  staff: string;
  kiosk: string;
  dir: string;
  cupsDir: string;
  req: <T = any>(method: string, path: string, o?: { body?: unknown; token?: string | null; headers?: Record<string, string>; raw?: boolean }) => Promise<{ status: number; body: T; headers: Headers; text: string }>;
  close: () => Promise<void>;
}

export async function startStation(
  o: Partial<StationOptions> & { configOver?: Partial<StationConfig>; dir?: string; keepDir?: boolean } = {},
): Promise<TestStation> {
  const td = o.dir ? { dir: o.dir, cleanup: () => {} } : tempDir();
  const cupsDir = join(td.dir, 'fake-cups-state');
  const station = createStation({
    log: silentLogger,
    exec: fakeCupsExec(cupsDir),
    statusPollMs: 0,
    queueTiming: { pollMs: 40, retryBaseMs: 60, maxAttempts: 4, heldTimeoutMs: 1500, jobTimeoutMs: 15_000 },
    webhooks: { tickMs: 100, retryBaseMs: 100 },
    mdns: { address: '127.0.0.1', port: PORTS.mdns, timeoutMs: 300 },
    readSysDeviceIds: () => [],
    ...o,
    config: o.config ?? testConfig(td.dir, o.configOver),
  });
  const { url } = await station.listen();
  const req: TestStation['req'] = async (method, path, ro = {}) => {
    // no keep-alive: every test file restarts stations on the same port, and a pooled socket to a closed
    // server would fail the next request with "other side closed"
    const headers: Record<string, string> = { connection: 'close', ...(ro.headers ?? {}) };
    if (ro.token) headers.authorization = `Bearer ${ro.token}`;
    let body: string | undefined;
    if (ro.body !== undefined) {
      body = typeof ro.body === 'string' ? ro.body : JSON.stringify(ro.body);
      headers['content-type'] ??= 'application/json';
    }
    const res = await fetch(url + path, { method, headers, body });
    const text = ro.raw ? '' : await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed as any, headers: res.headers, text };
  };
  let staff: string;
  let kiosk: string;
  try {
    staff = (await req<{ token: string }>('POST', '/api/auth/pin', { body: { pin: '2468' } })).body.token;
    kiosk = (await req<{ token: string }>('POST', '/api/auth/pin', { body: { pin: '2468', kiosk: true, name: 'Tab 4' } })).body.token;
  } catch (e) {
    await station.close();
    if (!o.keepDir) td.cleanup();
    throw e;
  }
  return {
    station,
    url,
    staff,
    kiosk,
    dir: td.dir,
    cupsDir,
    req,
    close: async () => {
      await station.close();
      if (!o.keepDir) td.cleanup();
    },
  };
}

export async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 8000, intervalMs = 25): Promise<NonNullable<T>> {
  const until = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v as NonNullable<T>;
    } catch (e) {
      last = e;
    }
    if (Date.now() > until) throw new Error(`waitFor timed out${last ? `: ${(last as Error).message}` : ''}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export const SAMPLE_CSV = [
  'Registration No,First Name,Last Name,Company,Designation,Ticket Type,Email',
  'REG-001,Priya,Raghunathan,Northwind Traders,CTO,Speaker,priya@example.com',
  'REG-002,José,Álvarez,"Contoso, Ltd",Head of Ops,Delegate,jose@example.com',
  'REG-003,Anita,Rao,Fabrikam,Designer,VIP,anita@example.com',
  'REG-004,Rahul,Mehta,Northwind Traders,Engineer,Delegate,rahul@example.com',
  'REG-005,Ann,Lee,Adatum,Producer,Staff,ann@example.com',
].join('\r\n');
