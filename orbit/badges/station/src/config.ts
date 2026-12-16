/** Station configuration from environment variables (all optional). */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LogLevel } from './log.ts';

export interface StationConfig {
  /** HTTP port. Env PORT, default 7300. */
  port: number;
  /** Bind address. Env STATION_HOST, default 0.0.0.0 (the kiosk tablet reaches it over Wi-Fi). */
  host: string;
  /** SQLite DB + virtual printer output + spool. Env STATION_DATA_DIR, default ./station-data. */
  dataDir: string;
  /** Staff PIN. Env STATION_PIN. When unset, a random 6-digit PIN is generated and printed on first run. */
  pin?: string;
  /** Orbit hub base URL (http://hub:8787). Env HUB_URL. */
  hubUrl?: string;
  /** Kiosk PWA build to serve. Env KIOSK_DIST, default ../kiosk/dist. */
  kioskDist: string;
  /** Extra CORS origins (comma separated) in addition to the corsOrigins setting. Env STATION_CORS_ORIGINS. */
  corsOrigins: string[];
  /** Allow the Vite dev server origins (http://localhost:5173 etc). Env STATION_DEV=1. */
  dev: boolean;
  logLevel: LogLevel;
  /** Station display name (webhooks, hub). Env STATION_NAME. */
  name?: string;
  /**
   * usb-direct device roots. Env STATION_USB_DEV_ROOT (default /dev/usb) and STATION_USB_SYS_ROOT (default
   * /sys/class/usbmisc). Only for rehearsals and end-to-end tests with a fake usblp device (a plain file).
   */
  usb?: { devRoot?: string; sysRoot?: string };
}

const here = dirname(fileURLToPath(import.meta.url));
export const STATION_ROOT = resolve(here, '..');
export const DEFAULT_KIOSK_DIST = resolve(here, '..', '..', 'kiosk', 'dist');
export const VERSION = '1.0.0';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): StationConfig {
  const port = Number(env.PORT ?? 7300);
  return {
    port: Number.isInteger(port) && port >= 0 && port < 65536 ? port : 7300,
    host: env.STATION_HOST || '0.0.0.0',
    dataDir: resolve(env.STATION_DATA_DIR || join(process.cwd(), 'station-data')),
    pin: env.STATION_PIN || undefined,
    hubUrl: env.HUB_URL ? env.HUB_URL.replace(/\/+$/, '') : undefined,
    kioskDist: resolve(env.KIOSK_DIST || DEFAULT_KIOSK_DIST),
    corsOrigins: (env.STATION_CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    dev: env.STATION_DEV === '1' || env.NODE_ENV === 'development',
    logLevel: (['debug', 'info', 'warn', 'error', 'silent'].includes(env.LOG_LEVEL ?? '') ? env.LOG_LEVEL : 'info') as LogLevel,
    name: env.STATION_NAME || undefined,
    usb:
      env.STATION_USB_DEV_ROOT || env.STATION_USB_SYS_ROOT
        ? { devRoot: env.STATION_USB_DEV_ROOT ? resolve(env.STATION_USB_DEV_ROOT) : undefined, sysRoot: env.STATION_USB_SYS_ROOT ? resolve(env.STATION_USB_SYS_ROOT) : undefined }
        : undefined,
  };
}
