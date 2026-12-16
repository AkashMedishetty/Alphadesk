#!/usr/bin/env node
/**
 * Orbit Badge Station CLI.
 *   station start                       run the server (PORT, STATION_DATA_DIR, STATION_PIN, HUB_URL…)
 *   station pair-hub [--hub URL]        pair with the Orbit hub as a helper device (prompts for the 6-digit code)
 *   station create-api-key [name]       create an API key for the on-site software (shown once)
 *   station reset-pin [pin]             set a new staff PIN (random when omitted)
 *   station import <file.csv> [--dry-run]
 *   station virtual-printer [--port 7391] [--formats both] [--out dir]   fake IPP printer for rehearsals
 */
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Auth } from './auth.ts';
import { loadConfig, VERSION } from './config.ts';
import { Db } from './db.ts';
import { pairWithHub } from './hub.ts';
import { importCsv } from './routes.ts';
import { Settings } from './settings.ts';
import { createStation } from './station.ts';

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i >= 0) return args[i + 1];
  const pref = args.find((a) => a.startsWith(name + '='));
  return pref ? pref.slice(name.length + 1) : undefined;
}

function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${port}`);
  }
  return out;
}

function openStore() {
  const config = loadConfig();
  const db = new Db(join(config.dataDir, 'station.db'));
  return { config, db, settings: new Settings(db) };
}

async function start(): Promise<void> {
  const config = loadConfig();
  const station = createStation({ config });
  const { port } = await station.listen();
  const log = station.log;
  log.info(`Orbit Badge Station ${VERSION} listening on port ${port}`, { dataDir: config.dataDir });
  for (const u of lanUrls(port)) log.info(`  kiosk: ${u}`);
  if (station.generatedPin) {
    process.stdout.write(`\n  ┌──────────────────────────────────────────┐\n  │  Staff PIN (first run): ${station.generatedPin.padEnd(17)}│\n  │  Change it in Staff → Settings, or run   │\n  │  "station reset-pin".                    │\n  └──────────────────────────────────────────┘\n\n`);
  }
  if (station.hubLink) log.info('Orbit hub link enabled');
  else if (config.hubUrl) log.info('HUB_URL is set but the station is not paired: run "station pair-hub"');
  let stopping = false;
  const stop = async (sig: string) => {
    if (stopping) process.exit(1);
    stopping = true;
    log.info(`${sig} received, shutting down…`);
    const t = setTimeout(() => process.exit(1), 15_000);
    t.unref();
    await station.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

async function pairHub(args: string[]): Promise<void> {
  const { config, db, settings } = openStore();
  const hubUrl = (arg(args, '--hub') ?? config.hubUrl ?? settings.getRaw<string | null>('hubUrl', null))?.replace(/\/+$/, '');
  if (!hubUrl) throw new Error('Set HUB_URL (or pass --hub http://hub:8787)');
  const name = arg(args, '--name') ?? (settings.get('stationName') || 'Badge Station');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const res = await pairWithHub({
      hubUrl,
      name,
      promptCode: () => rl.question(`A 6-digit pairing code is now shown on your Orbit hub / devices.\nEnter it here: `),
    });
    settings.setRaw('hubUrl', hubUrl);
    settings.setRaw('hubToken', res.deviceToken);
    settings.setRaw('hubDeviceId', res.device?.id ?? null);
    process.stdout.write(`Paired with ${hubUrl} as "${res.device?.name ?? name}". Restart the station to connect.\n`);
  } finally {
    rl.close();
    db.close();
  }
}

function createApiKey(args: string[]): void {
  const { db, settings } = openStore();
  const auth = new Auth(db, settings);
  const k = auth.createApiKey(args[0] ?? 'On-site software');
  process.stdout.write(`API key "${k.name}" (id ${k.id}) — shown once, store it in your on-site software:\n\n  ${k.key}\n\nUse it as the X-Api-Key header for /api/v1/*.\n`);
  db.close();
}

function resetPin(args: string[]): void {
  const { db, settings } = openStore();
  const auth = new Auth(db, settings);
  const pin = args[0] ?? String(Math.floor(100000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 900000)));
  auth.setPin(pin);
  process.stdout.write(`Staff PIN set to ${pin}. All staff sessions were signed out.\n`);
  db.close();
}

async function importFile(args: string[]): Promise<void> {
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) throw new Error('usage: station import <file.csv> [--dry-run]');
  const csv = readFileSync(file, 'utf8');
  const station = createStation({ config: loadConfig(), background: false });
  try {
    const res = importCsv(station, csv, { dryRun: args.includes('--dry-run') });
    process.stdout.write(JSON.stringify({ ...res, preview: undefined }, null, 2) + '\n');
  } finally {
    await station.close();
  }
}

async function virtualPrinter(args: string[]): Promise<void> {
  const { FakeIppPrinter } = await import('@orbit/badge-core/node');
  const p = await FakeIppPrinter.start({
    port: Number(arg(args, '--port') ?? 7391),
    host: arg(args, '--host') ?? '0.0.0.0',
    formats: (arg(args, '--formats') as 'pwg' | 'urf' | 'both') ?? 'both',
    outDir: arg(args, '--out') ?? join(loadConfig().dataDir, 'virtual-ipp'),
    processingMs: Number(arg(args, '--processing-ms') ?? 1500),
    log: (m) => process.stdout.write(m + '\n'),
  });
  process.stdout.write(`Virtual IPP printer at ${p.uri} — add it in Printer setup (backend ipp). Ctrl+C to stop.\n`);
  const stop = () => void p.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

const HELP = `Orbit Badge Station ${VERSION}

Usage: station <command>
  start                          Run the station server (default)
  pair-hub [--hub URL] [--name]  Pair with the Orbit hub (HUB_URL)
  create-api-key [name]          Create an X-Api-Key for the on-site software
  reset-pin [pin]                Set the staff PIN
  import <file.csv> [--dry-run]  Import attendees from CSV
  virtual-printer [--port 7391]  Run a fake IPP printer (writes PNGs) for rehearsals

Environment: PORT (7300) · STATION_HOST (0.0.0.0) · STATION_DATA_DIR (./station-data) · STATION_PIN ·
             HUB_URL · KIOSK_DIST · STATION_CORS_ORIGINS · STATION_DEV=1 · STATION_NAME · LOG_LEVEL
`;

async function main(): Promise<void> {
  const [cmd = 'start', ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'start':
      return start();
    case 'pair-hub':
      return pairHub(rest);
    case 'create-api-key':
      return createApiKey(rest);
    case 'reset-pin':
      return resetPin(rest);
    case 'import':
      return importFile(rest);
    case 'virtual-printer':
      return virtualPrinter(rest);
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(HELP);
      return;
    default:
      process.stderr.write(`Unknown command: ${cmd}\n\n${HELP}`);
      process.exit(2);
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`Error: ${(e as Error).message}\n`);
  process.exit(1);
});
