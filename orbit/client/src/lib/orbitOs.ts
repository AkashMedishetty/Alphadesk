/**
 * Orbit OS (the Orbit tablet): the client is the whole UI there, so it also carries the tablet's
 * own controls. They come from the local device service (os/device/orbit-device.mjs) on
 * 127.0.0.1:8790, which only answers requests with the X-Orbit-Device header from this origin.
 */
import { detectPlatform } from './platform.ts';

export const DEVICE_URL = 'http://127.0.0.1:8790';

/** True when this client runs as the Orbit OS shell (opened with ?platform=orbit-os). */
export const isOrbitOS = (): boolean => detectPlatform().platform === 'orbit-os';

export interface TabletStatus {
  battery: { percent: number | null; status: string | null; charging: boolean };
  brightness: { percent: number } | null;
  wifi: { available: boolean; enabled: boolean; state: string; ssid: string | null; signal: number | null };
  os: { release: string | null; uptimeS: number | null };
}

export interface WifiNetwork {
  ssid: string;
  signal: number;
  secure: boolean;
  active: boolean;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const r = await fetch(DEVICE_URL + path, {
    method,
    headers: { 'x-orbit-device': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error || `device service: HTTP ${r.status}`);
  return data;
}

export const tablet = {
  status: () => call<TabletStatus>('GET', '/status'),
  networks: () => call<{ networks: WifiNetwork[] }>('GET', '/wifi/networks').then((r) => r.networks),
  brightness: (percent: number) => call<{ percent: number }>('POST', '/brightness', { percent }),
  wifiRadio: (on: boolean) => call('POST', '/wifi/radio', { on }),
  connect: (ssid: string, password?: string) => call('POST', '/wifi/connect', { ssid, password }),
  forget: (ssid: string) => call('POST', '/wifi/forget', { ssid }),
  /** Switch the screen to the personal WhatsApp panel (WhatsApp Web) or back to Orbit. */
  show: (app: 'orbit' | 'whatsapp') => call('POST', '/apps/show', { app }),
  power: (action: 'restart' | 'poweroff') => call('POST', '/power', { action }),
  /** The on-device hub's setup secret (first run on Orbit OS; local client origin only). */
  setupSecret: () => call<{ secret: string | null }>('GET', '/setup-secret').then((r) => r.secret),
};
