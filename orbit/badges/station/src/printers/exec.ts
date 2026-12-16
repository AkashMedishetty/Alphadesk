/** Injectable command runner (CUPS tools). Never throws for a non-zero exit; ENOENT → code 127. */
import { execFile } from 'node:child_process';

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

export type Exec = (cmd: string, args: string[], opts?: { timeoutMs?: number }) => Promise<ExecResult>;

export function createExec(env: NodeJS.ProcessEnv = process.env): Exec {
  return (cmd, args, opts = {}) =>
    new Promise((resolve) => {
      execFile(cmd, args, { env: { ...env, LANG: 'C', LC_ALL: 'C' }, timeout: opts.timeoutMs ?? 15_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const e = err as NodeJS.ErrnoException & { code?: string | number; killed?: boolean };
          if (e.code === 'ENOENT') return resolve({ stdout: '', stderr: `${cmd}: command not found`, code: 127 });
          if (e.killed) return resolve({ stdout: String(stdout), stderr: `${cmd}: timed out`, code: 124 });
          return resolve({ stdout: String(stdout), stderr: String(stderr || e.message), code: typeof e.code === 'number' ? e.code : 1 });
        }
        resolve({ stdout: String(stdout), stderr: String(stderr), code: 0 });
      });
    });
}

/** Shell-quote for display only (we never run through a shell). */
export function shellQuote(args: string[]): string {
  return args.map((a) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ');
}
