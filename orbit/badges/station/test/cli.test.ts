/** CLI (bin/station.mjs → src/cli.ts) and source-level guards. */
import { execFile, spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Db } from '../src/db.ts';
import { here, SAMPLE_CSV, tempDir, waitFor } from './helpers.ts';

const run = promisify(execFile);
const BIN = join(here, '..', 'bin', 'station.mjs');

describe('station CLI', () => {
  let td: ReturnType<typeof tempDir>;
  const env = () => ({ ...process.env, STATION_DATA_DIR: td.dir, LOG_LEVEL: 'silent' });
  beforeEach(() => {
    td = tempDir();
  });
  afterEach(() => td.cleanup());

  it('prints help', async () => {
    const r = await run(process.execPath, [BIN, 'help'], { env: env() });
    expect(r.stdout).toMatch(/pair-hub/);
    expect(r.stdout).toMatch(/create-api-key/);
  });

  it('creates an API key (shown once, stored hashed), resets the PIN and imports a CSV', async () => {
    const k = await run(process.execPath, [BIN, 'create-api-key', 'Registration'], { env: env() });
    const key = /\b(obk_[A-Za-z0-9_-]+)/.exec(k.stdout)?.[1];
    expect(key).toBeTruthy();
    const p = await run(process.execPath, [BIN, 'reset-pin', '975310'], { env: env() });
    expect(p.stdout).toMatch(/975310/);
    const csv = join(td.dir, 'people.csv');
    writeFileSync(csv, SAMPLE_CSV);
    const dry = JSON.parse((await run(process.execPath, [BIN, 'import', csv, '--dry-run'], { env: env() })).stdout);
    expect(dry).toMatchObject({ dryRun: true, total: 5, new: 5 });
    const imp = JSON.parse((await run(process.execPath, [BIN, 'import', csv], { env: env() })).stdout);
    expect(imp).toMatchObject({ dryRun: false, inserted: 5 });

    const db = new Db(join(td.dir, 'station.db'));
    try {
      const keys = db.all<{ key_hash: string; name: string }>('SELECT key_hash, name FROM api_keys');
      expect(keys).toHaveLength(1);
      expect(keys[0]!.name).toBe('Registration');
      expect(keys[0]!.key_hash).not.toContain(key!);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM attendees')!.n).toBe(5);
    } finally {
      db.close();
    }
  });

  it('starts, prints the first-run PIN, serves, and shuts down gracefully on SIGTERM', async () => {
    const child = spawn(process.execPath, [BIN, 'start'], { env: { ...env(), PORT: '7309', STATION_HOST: '127.0.0.1', STATION_PIN: '' } });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    try {
      const pin = await waitFor(() => /Staff PIN \(first run\): (\d{6})/.exec(out)?.[1], 15_000);
      const health = await waitFor(async () => {
        const r = await fetch('http://127.0.0.1:7309/api/health', { headers: { connection: 'close' } }).catch(() => null);
        return r?.ok ? r.json() : null;
      });
      expect(health).toMatchObject({ ok: true, version: expect.any(String) });
      const login = await fetch('http://127.0.0.1:7309/api/auth/pin', { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ pin }) });
      expect(login.status).toBe(200);
    } finally {
      const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    }
    await expect(fetch('http://127.0.0.1:7309/api/health')).rejects.toThrow();
  });

  it('rejects unknown commands', async () => {
    await expect(run(process.execPath, [BIN, 'frobnicate'], { env: env() })).rejects.toMatchObject({ code: 2 });
  });
});

describe('source guards', () => {
  it('station sources use only erasable TypeScript (they also run under strip-only Node)', () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name.endsWith('.ts')) files.push(join(d, e.name));
      }
    };
    walk(join(here, '..', 'src'));
    expect(files.length).toBeGreaterThan(20);
    // the libraries the station imports at runtime must also run under plain strip-only Node
    walk(join(here, '..', '..', 'core', 'src'));
    walk(join(here, '..', '..', 'driver', 'src'));
    for (const f of files) expect(() => stripTypeScriptTypes(readFileSync(f, 'utf8'), { mode: 'strip' }), f).not.toThrow();
  });

  it('loads the USB driver lazily (the station boots even if it cannot be loaded)', () => {
    const src = readFileSync(join(here, '..', 'src', 'printers', 'usb-direct.ts'), 'utf8');
    for (const m of src.matchAll(/^import (?!type )[^;]*from '(@orbit\/pantum-driver[^']*)'/gm)) throw new Error(`static value import of ${m[1]}`);
  });
});
