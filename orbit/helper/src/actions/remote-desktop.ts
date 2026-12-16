/**
 * remote_desktop — makes this computer reachable from the tablet with Moonlight via Sunshine
 * (open-source game-stream host; low-latency, hardware encoded, works over LAN or Tailscale).
 * If Sunshine is installed we make sure it is running and return how to connect; otherwise we
 * return install instructions. We never install software on our own.
 */
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Sys } from './sys.ts';

export interface RemoteDesktopInfo {
  installed: boolean;
  running: boolean;
  started?: boolean;
  host: string;
  addresses: string[];
  /** Hint for the client: open Moonlight and add this host. */
  moonlight?: string;
  webUi?: string;
  instructions: string[];
}

const WIN_PATHS = ['C:\\Program Files\\Sunshine\\sunshine.exe', 'C:\\Program Files (x86)\\Sunshine\\sunshine.exe'];
const MAC_PATHS = ['/Applications/Sunshine.app', '/opt/homebrew/bin/sunshine', '/usr/local/bin/sunshine'];

/** Non-internal IPv4 addresses, Tailscale (100.64/10) first since it works away from the LAN too. */
export function lanAddresses(ifaces = os.networkInterfaces()): string[] {
  const out: string[] = [];
  for (const list of Object.values(ifaces)) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  const isTs = (ip: string) => {
    const [a, b] = ip.split('.').map(Number);
    return a === 100 && b >= 64 && b <= 127;
  };
  return [...out.filter(isTs), ...out.filter((ip) => !isTs(ip))];
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function locate(sys: Sys): Promise<string | undefined> {
  const onPath = await sys.which('sunshine');
  if (onPath) return onPath;
  const candidates = sys.platform === 'win32' ? WIN_PATHS : sys.platform === 'darwin' ? MAC_PATHS : ['/usr/bin/sunshine', '/usr/local/bin/sunshine'];
  for (const p of candidates) if (await exists(p)) return p;
  return undefined;
}

async function isRunning(sys: Sys): Promise<boolean> {
  try {
    if (sys.platform === 'win32') {
      const r = await sys.exec('tasklist.exe', ['/FI', 'IMAGENAME eq sunshine.exe', '/NH'], { timeoutMs: 5000 });
      return /sunshine\.exe/i.test(r.stdout);
    }
    const r = await sys.exec('pgrep', ['-x', 'sunshine'], { timeoutMs: 3000 });
    return r.code === 0;
  } catch {
    return false;
  }
}

function installInstructions(platform: NodeJS.Platform): string[] {
  const common = [
    'On the tablet install Moonlight (Android: Play Store / F-Droid; Orbit OS: flatpak com.moonlight_stream.Moonlight).',
    'Pair: open Sunshine web UI on this computer (https://localhost:47990), enter the PIN Moonlight shows.',
    'Away from the office: install Tailscale on both devices and connect to the 100.x address.',
  ];
  if (platform === 'darwin') return ['Install Sunshine: brew install --cask sunshine   (or download from https://github.com/LizardByte/Sunshine/releases)', 'Grant Screen Recording + Accessibility to Sunshine in System Settings → Privacy & Security.', ...common];
  if (platform === 'win32') return ['Install Sunshine: winget install LizardByte.Sunshine   (or the installer from https://github.com/LizardByte/Sunshine/releases)', ...common];
  return ['Install Sunshine: Flatpak (flatpak install flathub dev.lizardbyte.app.Sunshine) or the .deb/.rpm from https://github.com/LizardByte/Sunshine/releases', ...common];
}

export async function remoteDesktop(sys: Sys, startDetached: (file: string) => void = defaultStart): Promise<RemoteDesktopInfo> {
  const host = os.hostname();
  const addresses = lanAddresses();
  const bin = await locate(sys);
  if (!bin) {
    return { installed: false, running: false, host, addresses, instructions: installInstructions(sys.platform) };
  }
  let running = await isRunning(sys);
  let started = false;
  if (!running) {
    startDetached(bin);
    started = true;
    await new Promise((r) => setTimeout(r, 1500));
    running = await isRunning(sys);
  }
  const target = addresses[0] ?? host;
  return {
    installed: true,
    running,
    started,
    host,
    addresses,
    moonlight: `moonlight://${target}`,
    webUi: 'https://localhost:47990',
    instructions: running
      ? [`Open Moonlight on the tablet and add host ${target} (pair once with the PIN via ${'https://localhost:47990'}).`]
      : ['Sunshine is installed but did not start — open it once manually to finish its setup.', ...installInstructions(sys.platform).slice(1)],
  };
}

function defaultStart(file: string): void {
  // macOS .app bundles are launched through `open -a`; everything else directly. No shell.
  const [cmd, args] = file.endsWith('.app') ? ['open', ['-a', file]] : [file, [] as string[]];
  const child = spawn(cmd, args as string[], { detached: true, stdio: 'ignore', windowsHide: true, shell: false, cwd: path.dirname(file) });
  child.on('error', () => undefined);
  child.unref();
}
