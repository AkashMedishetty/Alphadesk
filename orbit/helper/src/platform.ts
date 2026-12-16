import os from 'node:os';

export type HelperPlatform = 'macos' | 'windows' | 'linux';

/** Maps Node's os.platform() onto the protocol's Device.platform values. */
export function helperPlatform(p: NodeJS.Platform = os.platform()): HelperPlatform {
  if (p === 'darwin') return 'macos';
  if (p === 'win32') return 'windows';
  return 'linux'; // linux, freebsd, openbsd... all use the freedesktop tooling path
}
