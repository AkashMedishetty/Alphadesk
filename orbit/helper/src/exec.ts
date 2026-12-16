/**
 * The only place the helper starts child processes. Everything goes through `execFile` with an
 * argument array — never a shell string — so values coming from the hub (notification text,
 * clipboard contents, URLs) can never be interpreted as shell syntax.
 */
import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';

export interface ExecOptions {
  timeoutMs?: number;
  /** Written to the child's stdin, then stdin is closed. */
  input?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  maxBuffer?: number;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  /** Exit code; null when the process was killed (timeout / signal). */
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
}

export type ExecFn = (file: string, args: readonly string[], opts?: ExecOptions) => Promise<ExecResult>;

/** Raised when the executable itself could not be started (ENOENT, EACCES...). */
export class SpawnError extends Error {
  constructor(
    readonly file: string,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'SpawnError';
  }
}

/**
 * Runs `file` with `args` (no shell). Resolves with output even on non-zero exit; rejects only with
 * SpawnError when the program could not be started at all.
 */
export const realExec: ExecFn = (file, args, opts = {}) =>
  new Promise<ExecResult>((resolve, reject) => {
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const child = execFile(
      file,
      [...args],
      {
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
        cwd: opts.cwd,
        env: opts.env ?? process.env,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals; code?: number | string }) | null;
        if (e && typeof e.code === 'string' && e.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          reject(new SpawnError(file, e.code, `${path.basename(file)}: ${e.message}`));
          return;
        }
        const signal = (e?.signal ?? null) as NodeJS.Signals | null;
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          code: e ? (typeof e.code === 'number' ? e.code : null) : 0,
          signal,
          timedOut: Boolean(e?.killed && signal === 'SIGKILL'),
        });
      },
    );
    child.stdin?.on('error', () => {
      /* child may exit before reading stdin; ignore EPIPE */
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
    else child.stdin?.end();
  });

/** Finds an executable on PATH without invoking a shell (`which` replacement). */
export async function findExecutable(name: string, envPath = process.env.PATH ?? ''): Promise<string | undefined> {
  if (path.isAbsolute(name)) return (await isExecutable(name)) ? name : undefined;
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      if (await isExecutable(candidate)) return candidate;
      if (ext && (await isExecutable(path.join(dir, name + ext)))) return path.join(dir, name + ext);
    }
  }
  return undefined;
}

async function isExecutable(p: string): Promise<boolean> {
  try {
    await access(p, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
