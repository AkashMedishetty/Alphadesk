/** Device status for the Orbit device card. Every probe is best-effort and cheap; failures are omitted. */
import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { helperPlatform } from '../platform.ts';
import { PS_FLAGS, type Sys } from './sys.ts';

export type StatusValue = string | number | boolean;
export type Status = Record<string, StatusValue>;

export interface Battery {
  percent: number;
  charging: boolean;
}

/** Parses `pmset -g batt`: " -InternalBattery-0 (id=…)	87%; charging; 1:02 remaining present: true" */
export function parsePmset(out: string): Battery | undefined {
  const m = /(\d{1,3})%;\s*([^;]+);/.exec(out);
  if (!m) return undefined;
  const state = m[2].trim().toLowerCase();
  return { percent: clampPct(Number(m[1])), charging: state === 'charging' || state === 'charged' || state === 'finishing charge' || state.includes('ac attached') };
}

/**
 * Parses the output of our PowerShell probe: "<EstimatedChargeRemaining>,<BatteryStatus>".
 * BatteryStatus 1 = discharging; 2 = AC; 3..5 fully charged/low/critical on AC varies; 6..9 charging.
 */
export function parseWinBattery(out: string): Battery | undefined {
  const m = /^\s*(\d{1,3})\s*,\s*(\d+)\s*$/m.exec(out);
  if (!m) return undefined;
  const status = Number(m[2]);
  return { percent: clampPct(Number(m[1])), charging: status === 2 || status === 3 || (status >= 6 && status <= 9) };
}

/** Reads /sys/class/power_supply/<BAT>/{type,capacity,status}. `root` is injectable for tests. */
export async function linuxBattery(root = '/sys/class/power_supply'): Promise<Battery | undefined> {
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return undefined;
  }
  for (const name of entries.sort()) {
    const dir = path.join(root, name);
    try {
      const type = (await readFile(path.join(dir, 'type'), 'utf8')).trim();
      if (type !== 'Battery') continue;
      const scope = await readFile(path.join(dir, 'scope'), 'utf8').catch(() => '');
      if (scope.trim() === 'Device') continue; // mouse/keyboard batteries
      const cap = Number((await readFile(path.join(dir, 'capacity'), 'utf8')).trim());
      if (!Number.isFinite(cap)) continue;
      const st = (await readFile(path.join(dir, 'status'), 'utf8').catch(() => '')).trim().toLowerCase();
      return { percent: clampPct(cap), charging: st === 'charging' || st === 'full' || st === 'not charging' };
    } catch {
      continue;
    }
  }
  return undefined;
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export async function battery(sys: Sys): Promise<Battery | undefined> {
  try {
    if (sys.platform === 'darwin') {
      const r = await sys.exec('pmset', ['-g', 'batt'], { timeoutMs: 3000 });
      return r.code === 0 ? parsePmset(r.stdout) : undefined;
    }
    if (sys.platform === 'win32') {
      const script = '$b=Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining),$($b.BatteryStatus)" }';
      const r = await sys.exec('powershell.exe', [...PS_FLAGS, script], { timeoutMs: 8000 });
      return r.code === 0 ? parseWinBattery(r.stdout) : undefined;
    }
    return await linuxBattery();
  } catch {
    return undefined;
  }
}

/** CPU busy % over a short sample (works on Windows too, where os.loadavg() is always 0). */
export async function cpuLoadPct(sampleMs = 250): Promise<number> {
  const snap = () => os.cpus().reduce((acc, c) => {
    const t = c.times;
    acc.idle += t.idle;
    acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return acc;
  }, { idle: 0, total: 0 });
  const a = snap();
  await new Promise((r) => setTimeout(r, sampleMs));
  const b = snap();
  const total = b.total - a.total;
  if (total <= 0) return 0;
  return Math.round(((total - (b.idle - a.idle)) / total) * 100);
}

export async function frontmostApp(sys: Sys): Promise<string | undefined> {
  if (sys.platform !== 'darwin') return undefined;
  try {
    const r = await sys.exec('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'], { timeoutMs: 3000 });
    const name = r.stdout.trim();
    return r.code === 0 && name ? name.slice(0, 80) : undefined;
  } catch {
    return undefined;
  }
}

export async function collectStatus(sys: Sys, opts: { reportFrontApp: boolean; version: string }): Promise<Status> {
  const [bat, cpu, front] = await Promise.all([
    battery(sys),
    cpuLoadPct().catch(() => undefined),
    opts.reportFrontApp ? frontmostApp(sys) : Promise.resolve(undefined),
  ]);
  const status: Status = {
    hostname: os.hostname().slice(0, 80),
    platform: helperPlatform(sys.platform),
    os: `${os.type()} ${os.release()}`.slice(0, 80),
    arch: os.arch(),
    uptimeS: Math.round(os.uptime()),
    memUsedPct: Math.round((1 - os.freemem() / os.totalmem()) * 100),
    memTotalGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    helperVersion: opts.version,
  };
  if (cpu !== undefined) status.cpuPct = cpu;
  if (sys.platform !== 'win32') status.load1 = Math.round(os.loadavg()[0] * 100) / 100;
  if (bat) {
    status.batteryPct = bat.percent;
    status.charging = bat.charging;
  }
  if (front) status.frontApp = front;
  return status;
}
