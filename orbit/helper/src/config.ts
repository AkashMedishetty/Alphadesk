/**
 * Helper config: hub URL + device token + local safety policy. Stored as JSON with mode 0600.
 *   macOS / Linux: ~/.config/orbit/helper.json  (respects $XDG_CONFIG_HOME)
 *   Windows:       %APPDATA%\Orbit\helper.json
 * Override with ORBIT_HELPER_CONFIG=/path/to/helper.json (used by tests and multi-hub setups).
 */
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface HelperConfig {
  /** Hub base URL, e.g. https://orbit.example.com (no trailing slash). */
  hubUrl: string;
  /** Device token issued by /api/pair/complete. Secret — never logged. */
  token: string;
  deviceId: string;
  deviceName: string;
  /**
   * Allow the hub to execute commands here. Even when true, the hub only sends `run` after a human
   * approved it in Orbit. Default false: `run` answers "run disabled on this device".
   */
  allowRun: boolean;
  /**
   * Allow `run` to use a shell (/bin/sh -c, or PowerShell on Windows) so pipes/redirects work.
   * Default false: commands are split into argv and executed directly.
   */
  runShell: boolean;
  /** If non-empty, only these executables (basename, case-insensitive on Windows) may be run. Shell mode is then refused. */
  allowedCommands: string[];
  /** Push local clipboard changes to the hub (every 1.5 s) and accept clipboard.set. */
  syncClipboard: boolean;
  /** Include the frontmost app name in status (macOS only). Off by default for privacy. */
  reportFrontApp: boolean;
  /** Seconds between helper.status messages. */
  statusIntervalS: number;
}

export const DEFAULTS: Omit<HelperConfig, 'hubUrl' | 'token' | 'deviceId' | 'deviceName'> = {
  allowRun: false,
  runShell: false,
  allowedCommands: [],
  // Opt-in: the clipboard often holds passwords and OTPs.
  syncClipboard: false,
  reportFrontApp: false,
  statusIntervalS: 30,
};

/** Keys a user may change with `orbit-helper config set`. */
export const SETTABLE_KEYS = ['allowRun', 'runShell', 'allowedCommands', 'syncClipboard', 'reportFrontApp', 'statusIntervalS', 'deviceName', 'hubUrl'] as const;
export type SettableKey = (typeof SETTABLE_KEYS)[number];

export function configPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = os.homedir()): string {
  if (env.ORBIT_HELPER_CONFIG) return path.resolve(env.ORBIT_HELPER_CONFIG);
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.win32.join(appData, 'Orbit', 'helper.json');
  }
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'orbit', 'helper.json');
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Normalises a hub URL: must be http(s); strips trailing slashes, query and hash. */
export function normalizeHubUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    throw new ConfigError(`Invalid hub URL: ${input}`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ConfigError('Hub URL must start with https:// (or http:// on a trusted LAN)');
  u.hash = '';
  u.search = '';
  return u.toString().replace(/\/+$/, '');
}

/** Validates and fills defaults; unknown keys are dropped. */
export function parseConfig(raw: unknown): HelperConfig {
  if (!raw || typeof raw !== 'object') throw new ConfigError('Config is not a JSON object');
  const r = raw as Record<string, unknown>;
  const str = (k: string): string => {
    const v = r[k];
    if (typeof v !== 'string' || !v) throw new ConfigError(`Config is missing "${k}" — run: orbit-helper pair`);
    return v;
  };
  const bool = (k: keyof typeof DEFAULTS): boolean => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (DEFAULTS[k] as boolean));
  const interval = typeof r.statusIntervalS === 'number' && r.statusIntervalS >= 5 && r.statusIntervalS <= 3600 ? r.statusIntervalS : DEFAULTS.statusIntervalS;
  const allowed = Array.isArray(r.allowedCommands) ? r.allowedCommands.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  return {
    hubUrl: normalizeHubUrl(str('hubUrl')),
    token: str('token'),
    deviceId: str('deviceId'),
    deviceName: str('deviceName'),
    allowRun: bool('allowRun'),
    runShell: bool('runShell'),
    allowedCommands: allowed,
    syncClipboard: bool('syncClipboard'),
    reportFrontApp: bool('reportFrontApp'),
    statusIntervalS: interval,
  };
}

export async function loadConfig(file = configPath()): Promise<HelperConfig> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ConfigError(`Not paired yet (no ${file}). Run: orbit-helper pair --hub https://your-hub --name "My Mac"`);
    throw err;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ConfigError(`${file} is not valid JSON`);
  }
  return parseConfig(raw);
}

/** Reads the raw file if it exists (used to keep local settings when re-pairing). */
export async function loadPartialConfig(file = configPath()): Promise<Partial<HelperConfig>> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Partial<HelperConfig>;
  } catch {
    return {};
  }
}

/** Atomically writes the config with owner-only permissions (0600; dir 0700). */
export async function saveConfig(cfg: HelperConfig, file = configPath()): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  await chmod(tmp, 0o600).catch(() => undefined); // no-op on Windows (ACLs inherit from %APPDATA%, which is per-user)
  await rename(tmp, file);
  await chmod(file, 0o600).catch(() => undefined);
}

/** Parses a CLI value for `config set`. */
export function coerceSetting(key: SettableKey, value: string): HelperConfig[SettableKey] {
  switch (key) {
    case 'allowRun':
    case 'runShell':
    case 'syncClipboard':
    case 'reportFrontApp': {
      const v = value.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(v)) return true;
      if (['false', '0', 'no', 'off'].includes(v)) return false;
      throw new ConfigError(`${key} must be true or false`);
    }
    case 'statusIntervalS': {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 5 || n > 3600) throw new ConfigError('statusIntervalS must be between 5 and 3600');
      return Math.round(n);
    }
    case 'allowedCommands':
      return value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    case 'hubUrl':
      return normalizeHubUrl(value);
    case 'deviceName':
      if (!value.trim()) throw new ConfigError('deviceName cannot be empty');
      return value.trim().slice(0, 80);
  }
}

/** The config minus secrets, for printing. */
export function redact(cfg: HelperConfig): Record<string, unknown> {
  return { ...cfg, token: cfg.token ? `${cfg.token.slice(0, 4)}…(${cfg.token.length} chars)` : '' };
}
