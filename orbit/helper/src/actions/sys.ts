import type { ExecFn } from '../exec.ts';

/** Everything an action needs from the host. Injected so tests can fake the OS. */
export interface Sys {
  exec: ExecFn;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Resolves an executable on PATH (no shell). */
  which(name: string): Promise<string | undefined>;
}

/** Error whose message is safe to show to the user in Orbit. */
export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActionError';
  }
}

export function str(args: Record<string, unknown>, key: string, max = 10_000): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new ActionError(`"${key}" must be a string`);
  return v.length > max ? v.slice(0, max) : v;
}

/** PowerShell invocation flags used everywhere (fast start, no profile, no window). */
export const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'] as const;
