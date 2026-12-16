/**
 * Pairing: POST /api/pair/start → the hub shows a 6-digit code on the user's already-paired devices
 * (and its console) → the user types it here → POST /api/pair/complete → device token saved locally.
 */
import { DEFAULTS, type HelperConfig, loadPartialConfig, normalizeHubUrl, saveConfig } from './config.ts';
import { helperPlatform } from './platform.ts';

export interface PairOptions {
  hubUrl: string;
  name: string;
  /** Asks the user for the code. Returning '' aborts. */
  prompt: (question: string) => Promise<string>;
  print?: (line: string) => void;
  configFile: string;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
}

export class PairError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PairError';
  }
}

async function postJson<T>(f: typeof fetch, url: string, body: unknown): Promise<{ status: number; data: T & { error?: string } }> {
  let res: Response;
  try {
    res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw new PairError(`Cannot reach the hub at ${new URL(url).origin}: ${err instanceof Error ? err.message : String(err)}`);
  }
  let data: T & { error?: string };
  try {
    data = (await res.json()) as T & { error?: string };
  } catch {
    throw new PairError(`Hub returned a non-JSON response (HTTP ${res.status}) — is ${new URL(url).origin} really an Orbit hub?`);
  }
  return { status: res.status, data };
}

export async function pair(opts: PairOptions): Promise<HelperConfig> {
  const f = opts.fetchImpl ?? fetch;
  const print = opts.print ?? ((l: string) => console.log(l));
  const hubUrl = normalizeHubUrl(opts.hubUrl);
  const name = opts.name.trim().slice(0, 80);
  if (!name) throw new PairError('--name is required (e.g. --name "Akash\'s MacBook")');
  if (hubUrl.startsWith('http://')) print('Warning: hub URL is plain http:// — only do this on a trusted LAN.');

  const platform = helperPlatform(opts.platform);
  const start = await postJson<{ pairingId: string; expiresAt: string }>(f, `${hubUrl}/api/pair/start`, { name, kind: 'helper', platform });
  if (start.status !== 200 || !start.data.pairingId) throw new PairError(start.data.error ?? `Pairing could not start (HTTP ${start.status})`);
  const { pairingId, expiresAt } = start.data;

  print('');
  print(`Pairing "${name}" (${platform}) with ${hubUrl}`);
  print('A 6-digit pairing code is now shown on your other Orbit devices (urgent notice) and on the hub console.');
  print(`It is valid until ${new Date(expiresAt).toLocaleTimeString()}. Only enter it if you started this pairing.`);

  const maxAttempts = opts.maxAttempts ?? 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const code = (await opts.prompt('Pairing code: ')).replace(/\D/g, '');
    if (!code) throw new PairError('Pairing cancelled');
    if (code.length !== 6) {
      print('The code has 6 digits — try again.');
      continue;
    }
    const done = await postJson<{ deviceToken: string; device: { id: string; name: string }; user: { name: string } }>(f, `${hubUrl}/api/pair/complete`, { pairingId, code });
    if (done.status === 200 && done.data.deviceToken) {
      const prev = await loadPartialConfig(opts.configFile);
      const cfg: HelperConfig = {
        ...DEFAULTS,
        // keep the owner's local safety choices when re-pairing
        ...pickSettings(prev),
        hubUrl,
        token: done.data.deviceToken,
        deviceId: done.data.device.id,
        deviceName: done.data.device.name,
      };
      await saveConfig(cfg, opts.configFile);
      print(`Paired as "${cfg.deviceName}" for ${done.data.user?.name ?? 'you'}. Config saved to ${opts.configFile} (mode 600).`);
      print('Next: orbit-helper run   (or orbit-helper install-service to start at login)');
      if (!cfg.allowRun) print('Remote commands are OFF on this device. To allow approved commands: orbit-helper config set allowRun true');
      return cfg;
    }
    const msg = done.data.error ?? `HTTP ${done.status}`;
    if (done.status === 403 && /wrong code/i.test(msg) && attempt < maxAttempts) {
      print('Wrong code — try again.');
      continue;
    }
    throw new PairError(msg);
  }
  throw new PairError('Too many attempts; run pair again');
}

function pickSettings(prev: Partial<HelperConfig>): Partial<HelperConfig> {
  const out: Partial<HelperConfig> = {};
  for (const k of ['allowRun', 'runShell', 'syncClipboard', 'reportFrontApp'] as const) if (typeof prev[k] === 'boolean') out[k] = prev[k];
  if (Array.isArray(prev.allowedCommands)) out.allowedCommands = prev.allowedCommands.filter((x) => typeof x === 'string');
  if (typeof prev.statusIntervalS === 'number') out.statusIntervalS = prev.statusIntervalS;
  return out;
}
